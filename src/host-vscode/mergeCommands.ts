import * as path from "node:path";
import * as vscode from "vscode";
import { Branch, GitOps, MergeMode, RepoStore, Worktree } from "../core";
import type { BranchNode, WorktreeNode } from "./sidebar/views";

const MODES: Array<vscode.MessageItem & { mode: MergeMode }> = [
  { title: "Merge", mode: "merge" },
  { title: "Fast-forward only", mode: "fastForward" },
  { title: "Create merge commit", mode: "mergeCommit" },
];

export function registerMergeCommands(context: vscode.ExtensionContext, store: RepoStore, ops: GitOps): void {
  const active = new Set<string>();
  const register = <T>(name: string, run: (arg?: T) => Promise<void>) => {
    context.subscriptions.push(vscode.commands.registerCommand(`gitWorktreeGraph.${name}`, async (arg?: T) => {
      try {
        await run(arg);
      } catch (error) {
        void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      }
    }));
  };

  const targetFor = (arg: WorktreeNode | string | undefined) =>
    store.findWorktree(typeof arg === "string" ? arg : arg?.wt.path ?? "");

  const mutate = async <T>(wt: Worktree, run: () => Promise<T>): Promise<T> => {
    if (active.has(wt.path)) throw new Error("A merge operation is already running in this worktree.");
    active.add(wt.path);
    try {
      return await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Updating ${path.basename(wt.path)}` },
        run,
      );
    } finally {
      active.delete(wt.path);
      await store.refresh().catch((error) =>
        vscode.window.showWarningMessage(`Could not refresh Worktree Graph: ${String(error)}`),
      );
    }
  };

  const merge = async (selectedSource?: Branch, selectedTarget?: Worktree) => {
    const repo = selectedTarget ? store.repoForWorktree(selectedTarget.path) : store.snapshot;
    if (!repo) return;
    const candidates = repo.branches.filter((branch) =>
      branch.kind === "remote" || branch.name !== selectedTarget?.branch,
    );
    const source = selectedSource ?? (await vscode.window.showQuickPick(
      candidates.map((branch) => ({
        label: branch.name, description: branch.kind, detail: branch.tip.slice(0, 12), branch,
      })),
      { placeHolder: "Select the source branch to merge", matchOnDescription: true },
    ))?.branch;
    if (!source) return;

    const targets = repo.worktrees.filter((wt) =>
      wt.branch && wt.head && !wt.bare && !wt.prunable && wt.status &&
      !wt.status.mergeHead && (source.kind !== "local" || wt.branch !== source.name),
    );
    if (!targets.length) throw new Error("No worktree in this repository can receive the merge.");
    const target = selectedTarget ?? (await vscode.window.showQuickPick(
      targets.map((wt) => ({
        label: wt.branch!, description: path.basename(wt.path),
        detail: `${wt.path}${wt.status?.dirtyCount ? ` · ${wt.status.dirtyCount} changed files` : ""}`, wt,
      })),
      { placeHolder: "Select the worktree and branch to merge into", matchOnDescription: true, matchOnDetail: true },
    ))?.wt;
    if (!target) return;
    if (!target.branch || !targets.includes(target)) {
      throw new Error("Select a worktree on a branch without a pending merge.");
    }

    const { branch, head } = target;
    if (target.status?.dirtyCount) {
      throw new Error("The target worktree has uncommitted changes. Commit or stash them before merging.");
    }
    const choice = await vscode.window.showInformationMessage(
      `Merge ${source.name} into ${branch}?`,
      { modal: true, detail: `Target worktree: ${target.path}\nSource commit: ${source.tip.slice(0, 12)}\nTarget commit: ${head.slice(0, 12)}` },
      ...MODES,
    );
    if (!choice) return;
    const result = await mutate(target, () => ops.mergeBranch(target.path, { branch, head }, source, choice.mode));
    if (result === "paused") {
      await vscode.commands.executeCommand("gitWorktreeGraph.revealInGraph", target.path);
      void vscode.window.showWarningMessage(
        `Merge paused in ${branch}. Resolve and stage any conflicts, then finish or abort the merge.`,
      );
      return;
    }
    void vscode.window.showInformationMessage(
      result === "up-to-date" ? `${branch} is already up to date with ${source.name}.` : `Merged ${source.name} into ${branch}.`,
    );
  };

  register<BranchNode | { branch: Branch; targetPath?: string }>("mergeBranch", async (arg) => {
    const source = arg && "branch" in arg ? arg.branch : undefined;
    const targetPath = arg && "targetPath" in arg ? arg.targetPath : undefined;
    const target = targetPath ? store.findWorktree(targetPath) : undefined;
    if (!targetPath || target) await merge(source, target);
  });
  register<WorktreeNode | string>("mergeWorktreeBranch", async (arg) => {
    const sourceTree = targetFor(arg);
    const repo = sourceTree && store.repoForWorktree(sourceTree.path);
    const source = repo?.branches.find((branch) => branch.kind === "local" && branch.name === sourceTree?.branch);
    if (source) await merge(source);
  });
  register<WorktreeNode | string>("mergeIntoWorktree", async (arg) => {
    const target = targetFor(arg);
    if (target) await merge(undefined, target);
  });
  register<WorktreeNode | string>("finishMerge", async (arg) => {
    const wt = targetFor(arg);
    const mergeHead = wt?.status?.mergeHead;
    if (!wt?.branch || !mergeHead) return;
    if (wt.status?.changes.some((change) => change.area === "conflict")) {
      throw new Error("Resolve and stage all conflicts before finishing the merge.");
    }
    const branch = wt.branch;
    await mutate(wt, () => ops.finishMerge(wt.path, branch, mergeHead));
    void vscode.window.showInformationMessage(`Finished merge in ${branch}.`);
  });
  register<WorktreeNode | string>("abortMerge", async (arg) => {
    const wt = targetFor(arg);
    const mergeHead = wt?.status?.mergeHead;
    if (!wt?.branch || !mergeHead) return;
    const branch = wt.branch;
    const answer = await vscode.window.showWarningMessage(
      `Abort the merge in ${branch}?`,
      { modal: true, detail: `Git will attempt to restore ${wt.path} to its state before the merge. Conflict resolutions can be lost.` },
      "Abort Merge",
    );
    if (answer !== "Abort Merge") return;
    await mutate(wt, () => ops.abortMerge(wt.path, branch, mergeHead));
    void vscode.window.showInformationMessage(`Aborted merge in ${branch}.`);
  });
}
