import * as fs from "node:fs/promises";
import * as path from "node:path";
import { GitError, GitRunner } from "../git/runner";
import { parseStatusV2 } from "../git/parsers";
import { Branch, FileChange } from "../model/types";

import { readMergeHead } from "./discovery";

const MERGE_FLAGS = { merge: "--ff", fastForward: "--ff-only", mergeCommit: "--no-ff" } as const;
export type MergeMode = keyof typeof MERGE_FLAGS;
export type MergeResult = "merged" | "up-to-date" | "paused";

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

  async mergeBranch(
    worktree: string,
    target: { branch: string; head: string },
    source: Pick<Branch, "name" | "kind" | "tip">,
    mode: MergeMode,
  ): Promise<MergeResult> {
    const sourceRef = `refs/${source.kind === "local" ? "heads" : "remotes"}/${source.name}`;
    if (sourceRef === `refs/heads/${target.branch}`) throw new Error("Choose a different source branch.");
    await this.requireBranch(worktree, target.branch);
    const [head, tip, mergeHead, status] = await Promise.all([
      this.runner.text(worktree, ["rev-parse", "--verify", "HEAD"]),
      this.runner.text(worktree, ["rev-parse", "--verify", `${sourceRef}^{commit}`]),
      readMergeHead(this.runner, worktree),
      this.runner.text(worktree, ["status", "--porcelain=v2", "-z", "--untracked-files=normal", "--ignore-submodules=none"]),
    ]);
    if (head.trim() !== target.head || tip.trim() !== source.tip) {
      throw new Error("The source or target moved. Refresh and choose the branches again.");
    }
    if (mergeHead) throw new Error("Finish or abort the merge already in progress in this worktree.");
    if (parseStatusV2(status).changes.length) {
      throw new Error("The target worktree has uncommitted changes. Commit or stash them before merging.");
    }

    // Merge the confirmed commit even if the named source ref moves after the checks.
    const message = `Merge ${source.kind === "remote" ? "remote-tracking branch" : "branch"} '${source.name}' into ${target.branch}`;
    const args = ["merge", MERGE_FLAGS[mode], "--no-edit", "--no-autostash", "-m", message, "--", source.tip];
    const result = await this.runner.run(worktree, args, { allowFailure: true });
    if (result.code !== 0) {
      if (await readMergeHead(this.runner, worktree)) return "paused";
      throw new GitError("Git could not merge the branches", args, worktree, result.stderr || result.stdout.toString("utf8"), result.code);
    }
    const mergedHead = (await this.runner.text(worktree, ["rev-parse", "--verify", "HEAD"])).trim();
    return mergedHead === target.head ? "up-to-date" : "merged";
  }

  async finishMerge(worktree: string, branch: string, mergeHead: string): Promise<void> {
    await this.requirePendingMerge(worktree, branch, mergeHead);
    await this.runner.run(worktree, ["commit", "--no-edit"]);
  }

  async abortMerge(worktree: string, branch: string, mergeHead: string): Promise<void> {
    await this.requirePendingMerge(worktree, branch, mergeHead);
    await this.runner.run(worktree, ["merge", "--abort"]);
  }

  private async requirePendingMerge(worktree: string, branch: string, expected: string): Promise<void> {
    await this.requireBranch(worktree, branch);
    if (await readMergeHead(this.runner, worktree) !== expected) {
      throw new Error("The pending merge changed. Refresh the worktree and try again.");
    }
  }

  private async requireBranch(worktree: string, branch: string): Promise<void> {
    const result = await this.runner.run(worktree, ["symbolic-ref", "--quiet", "HEAD"], { allowFailure: true });
    if (result.code !== 0 || result.stdout.toString("utf8").trim() !== `refs/heads/${branch}`) {
      throw new Error("The target worktree is no longer on the selected branch. Refresh and try again.");
    }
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
