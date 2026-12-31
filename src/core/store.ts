import { EventEmitter } from "node:events";
import * as path from "node:path";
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
  private pending: Promise<void> = Promise.resolve();

  constructor(
    readonly runner: GitRunner,
    private readonly startPath: string,
  ) {}

  get snapshot(): Repo | null {
    return this.repo;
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
    const repo = this.repo;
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
    const repo = this.repo;
    if (!repo) {
      return [];
    }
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
    return this.repo?.worktrees.find((w) => w.path === p);
  }

  private async doRefresh(): Promise<void> {
    const resolved = await resolveRepo(this.runner, this.startPath);
    if (!resolved) {
      this.repo = null;
      this.emitter.emit("change", { scope: "all" } satisfies StoreChange);
      return;
    }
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
    this.repo = { root: resolved.root, commonDir: resolved.commonDir, worktrees, branches };
    this.emitter.emit("change", { scope: "all" } satisfies StoreChange);
  }
}
