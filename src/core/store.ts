import { EventEmitter } from "node:events";
import * as path from "node:path";
import { parseNulList } from "./git/parsers";
import { GitRunner } from "./git/runner";
import { Repo, Worktree } from "./model/types";
import {
  buildWorktree,
  listWorktrees,
  readBranches,
  readStatus,
  realpathSafe,
  resolveRepo,
  discoverAgents,
  workspaceRepoCandidates,
} from "./services/discovery";

export interface StoreChange {
  scope: "all" | "worktree";
  worktreePath?: string;
}

/**
 * Snapshot of a repository (all worktrees, wherever they live) with scoped refresh.
 * Never touches vscode; hosts subscribe to `onDidChange` and feed watchers via `watchTargets()`.
 */
export class RepoStore {
  private readonly emitter = new EventEmitter();
  private repo: Repo | null = null;
  private repos: Repo[] = [];
  private selectedRoot: string | undefined;
  private pending: Promise<void> = Promise.resolve();

  constructor(
    readonly runner: GitRunner,
    private readonly startPath: string,
    private readonly includeNested = false,
    private readonly additionalPaths: () => string[] = () => [],
    private readonly findGitMarkers?: (folder: string) => Promise<string[]>,
  ) {}

  get snapshot(): Repo | null {
    return this.repo;
  }

  get repositories(): readonly Repo[] { return this.repos; }
  get allWorktrees(): Worktree[] { return this.repos.flatMap((r) => r.worktrees); }
  repoForWorktree(p: string): Repo | undefined { return this.repos.find((r) => r.worktrees.some((w) => w.path === p)); }
  selectRepository(root: string): void {
    const repo = this.repos.find((r) => r.root === root);
    if (repo && repo !== this.repo) {
      this.selectedRoot = root;
      this.repo = repo;
      this.emitter.emit("change", { scope: "all" } satisfies StoreChange);
    }
  }

  onDidChange(listener: (change: StoreChange) => void): () => void {
    this.emitter.on("change", listener);
    return () => this.emitter.off("change", listener);
  }

  /** Git metadata events need fresh refs and status, but no workspace-wide search. */
  refresh(options: { reuseDiscovery?: boolean } = {}): Promise<Repo | null> {
    const run = this.pending.then(() => this.doRefresh(options.reuseDiscovery && this.repos.length > 0));
    this.pending = run.then(
      () => undefined,
      () => undefined,
    );
    return run.then(() => this.repo);
  }

  /** Refresh only one worktree's status and AGENTS.md docs. */
  async refreshWorktree(worktreePath: string): Promise<void> {
    const repo = this.repoForWorktree(worktreePath);
    const wt = repo?.worktrees.find((w) => w.path === worktreePath);
    if (!repo || !wt || wt.bare || wt.prunable) {
      return;
    }
    const main = repo.worktrees.find((w) => w.isMain)?.path ?? null;
    const [status, agents] = await Promise.all([
      readStatus(this.runner, wt.path).catch(() => null),
      discoverAgents(this.runner, wt.path, main).catch(() => wt.agents),
    ]);
    wt.status = status;
    wt.agents = agents;
    this.emitter.emit("change", { scope: "worktree", worktreePath } satisfies StoreChange);
  }

  /** Paths a host should watch (all outside the possibly-ignored working trees). */
  watchTargets(): string[] {
    return this.repos.flatMap((repo) => this.repoWatchTargets(repo));
  }

  private repoWatchTargets(repo: Repo): string[] {
    const c = repo.commonDir;
    const targets = [
      path.join(c, "worktrees"),
      path.join(c, "HEAD"),
      path.join(c, "refs"),
      path.join(c, "packed-refs"),
      path.join(c, "index"),
    ];
    for (const wt of repo.worktrees) {
      if (!wt.isMain && !wt.prunable) {
        const name = path.basename(wt.path);
        targets.push(path.join(c, "worktrees", name, "HEAD"), path.join(c, "worktrees", name, "index"));
      }
    }
    return targets;
  }

  findWorktree(p: string): Worktree | undefined {
    return this.allWorktrees.find((w) => w.path === p);
  }

  private async doRefresh(reuseDiscovery = false): Promise<void> {
    const folders = new Set([this.startPath, ...this.additionalPaths()]);
    const paths = new Set(reuseDiscovery ? this.repos.map((repo) => repo.root) : folders);
    const discover = this.includeNested && !reuseDiscovery;
    const repos: Repo[] = [];
    const seen = new Set<string>();
    const knownWorktrees = new Set<string>();
    for (const candidate of paths) {
      if (knownWorktrees.has(candidate)) continue;
      const resolved = await resolveRepo(this.runner, candidate).catch(() => null);
      if (!resolved) {
        // A plain workspace folder has no index to query. Ask the host for
        // candidates only for explicit folders, never for invalid search hits.
        if (discover && folders.has(candidate) && this.findGitMarkers) {
          const markers = await this.findGitMarkers(candidate).catch(() => []);
          for (const child of workspaceRepoCandidates(candidate, markers)) paths.add(child);
        }
        continue;
      }
      if (seen.has(resolved.commonDir)) continue;
      seen.add(resolved.commonDir);
      const repo = await this.loadRepo(resolved);
      repos.push(repo);
      if (discover) {
        for (const wt of repo.worktrees) {
          if (wt.bare || wt.prunable) continue;
          knownWorktrees.add(wt.path);
          for (const child of await this.nestedCandidates(wt.path).catch(() => [])) paths.add(child);
        }
      }
    }
    this.repos = repos;
    this.repo = repos.find((r) => r.root === this.selectedRoot) ?? repos[0] ?? null;
    this.selectedRoot = this.repo?.root;
    this.emitter.emit("change", { scope: "all" } satisfies StoreChange);
  }

  private async nestedCandidates(root: string): Promise<string[]> {
    const [tracked, untracked] = await Promise.all([
      this.runner.text(root, ["ls-files", "--stage", "-z"]),
      // Ignore individual files but keep directories traversable, even below an
      // ignored parent. Without --directory Git collapses only embedded repos.
      this.runner.text(root, [
        "ls-files", "--others", "-z", "-x", "*", "-x", "!*/", "-x", "node_modules/", "-x", ".venv/",
      ]),
    ]);
    return [
      ...parseNulList(tracked).filter((entry) => entry.startsWith("160000 ")).map((entry) => entry.slice(entry.indexOf("\t") + 1)),
      ...parseNulList(untracked).filter((entry) => entry.endsWith("/")),
    ].map((candidate) => path.resolve(root, candidate));
  }

  private async loadRepo(resolved: { root: string; commonDir: string }): Promise<Repo> {
    const raw = await listWorktrees(this.runner, resolved.root);
    const mainPath = raw[0] ? await realpathSafe(raw[0].path) : null;
    const [worktrees, branches] = await Promise.all([
      Promise.all(raw.map((r, i) => buildWorktree(this.runner, r, i, mainPath))),
      readBranches(this.runner, resolved.root, raw),
    ]);
    const realByRaw = new Map(raw.map((r, i) => [r.path, worktrees[i].path]));
    for (const b of branches) {
      if (b.worktreePath) {
        b.worktreePath = realByRaw.get(b.worktreePath) ?? b.worktreePath;
      }
    }
    return { root: resolved.root, commonDir: resolved.commonDir, worktrees, branches };
  }
}
