import * as fs from "node:fs/promises";
import * as path from "node:path";
import { GitRunner } from "../git/runner";
import { FileChange } from "../model/types";

/** Mutating operations. All take an explicit worktree path; nothing here knows about vscode. */
export class GitOps {
  constructor(private readonly runner: GitRunner) {}

  async stage(worktree: string, paths: string[]): Promise<void> {
    await this.runner.run(worktree, ["add", "-A", "--", ...paths]);
  }

  async unstage(worktree: string, paths: string[]): Promise<void> {
    await this.runner.run(worktree, ["reset", "-q", "--", ...paths]);
  }

  async discard(worktree: string, change: FileChange): Promise<void> {
    if (change.area === "untracked") {
      await this.runner.run(worktree, ["clean", "-fdq", "--", change.path]);
    } else if (change.area === "staged") {
      await this.runner.run(worktree, [
        "restore",
        "--source=HEAD",
        "--staged",
        "--worktree",
        "--",
        change.origPath ?? change.path,
        change.path,
      ]);
    } else {
      await this.runner.run(worktree, ["restore", "--", change.path]);
    }
  }

  async commit(worktree: string, message: string, all = false): Promise<void> {
    const args = ["commit", "-m", message];
    if (all) {
      await this.runner.run(worktree, ["add", "-A"]);
    }
    await this.runner.run(worktree, args);
  }

  async addWorktree(
    repoRoot: string,
    target: string,
    opts: { branch: string; create: boolean; startPoint?: string },
  ): Promise<void> {
    await fs.mkdir(path.dirname(target), { recursive: true });
    const args = ["worktree", "add"];
    if (opts.create) {
      args.push("-b", opts.branch, target);
      if (opts.startPoint) {
        args.push(opts.startPoint);
      }
    } else {
      args.push(target, opts.branch);
    }
    await this.runner.run(repoRoot, args);
  }

  async removeWorktree(repoRoot: string, target: string, force = false): Promise<void> {
    await this.runner.run(repoRoot, ["worktree", "remove", ...(force ? ["--force"] : []), target]);
  }

  async pruneWorktrees(repoRoot: string): Promise<void> {
    await this.runner.run(repoRoot, ["worktree", "prune"]);
  }

  async lockWorktree(repoRoot: string, target: string, lock: boolean): Promise<void> {
    await this.runner.run(repoRoot, ["worktree", lock ? "lock" : "unlock", target]);
  }

  /** Read a blob (`HEAD:path`, `:path`) as a buffer. Returns empty buffer if missing. */
  async readBlob(worktree: string, spec: string): Promise<Buffer> {
    const res = await this.runner.run(worktree, ["show", spec], { allowFailure: true });
    return res.code === 0 ? res.stdout : Buffer.alloc(0);
  }
}
