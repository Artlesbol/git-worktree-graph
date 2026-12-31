import { EventEmitter } from "node:events";
import * as path from "node:path";
import * as fs from "node:fs/promises";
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

  /** Serialised full refresh. */
  refresh(): Promise<Repo | null> {
    const run = this.pending.then(() => this.doRefresh());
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

  private async doRefresh(): Promise<void> {
    const paths = [this.startPath, ...this.additionalPaths()];
    const repos: Repo[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < paths.length; i++) {
      const resolved = await resolveRepo(this.runner, paths[i]).catch(() => null);
      if (!resolved || seen.has(resolved.commonDir)) continue;
      seen.add(resolved.commonDir);
      const repo = await this.loadRepo(resolved);
      repos.push(repo);
      if (this.includeNested) {
        for (const wt of repo.worktrees) {
          if (!wt.bare && !wt.prunable) paths.push(...await this.nestedCandidates(wt.path).catch(() => []));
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
      this.runner.text(root, ["ls-files", "--others", "--exclude-standard", "--directory", "-z"]),
    ]);
    const candidates = [
      ...tracked.split("\0").filter((entry) => entry.startsWith("160000 ")).map((entry) => entry.slice(entry.indexOf("\t") + 1)),
      ...untracked.split("\0").filter((entry) => entry.endsWith("/")),
    ];
    const results = await Promise.all(candidates.map(async (candidate) => {
      const full = path.join(root, candidate);
      try {
        if (!(await fs.stat(full)).isDirectory()) return null;
        const result = await this.runner.run(full, ["rev-parse", "--show-toplevel"], { allowFailure: true });
        if (result.code !== 0) return null;
        const top = await realpathSafe(result.stdout.toString("utf8").trim());
        return top === await realpathSafe(full) ? top : null;
      } catch { return null; }
    }));
    return results.filter((p): p is string => p !== null);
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
