import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { git, gitBuffer } from "./exec";
import {
  parseBranchLines,
  parseCommitLines,
  parseStatusPorcelainZ,
  parseWorktreePorcelain,
} from "./parse";
import { BranchInfo, CommitInfo, RepoSnapshot, WorktreeInfo } from "./types";

const COMMIT_LIMIT = 200;

export async function resolveRepoRoot(): Promise<string | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  for (const folder of folders) {
    const root = await tryRepoRoot(folder.uri.fsPath);
    if (root) {
      return root;
    }
  }

  const active = vscode.window.activeTextEditor?.document.uri;
  if (active?.scheme === "file") {
    return tryRepoRoot(path.dirname(active.fsPath));
  }
  return undefined;
}

async function tryRepoRoot(cwd: string): Promise<string | undefined> {
  try {
    const root = (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
    return root.length > 0 ? root : undefined;
  } catch {
    return undefined;
  }
}

export async function loadRepoSnapshot(repoRoot: string): Promise<RepoSnapshot> {
  const [worktreeOutput, branchOutput, commitOutput, refOutput, currentBranch] = await Promise.all([
    git(repoRoot, ["worktree", "list", "--porcelain"]),
    git(repoRoot, [
      "for-each-ref",
      "--format=%(refname:short)%09%(objectname)%09%(HEAD)",
      "refs/heads",
    ]),
    git(repoRoot, [
      "log",
      "--all",
      "--date-order",
      `--max-count=${COMMIT_LIMIT}`,
      "--pretty=format:%H%x09%P%x09%an%x09%ad%x09%s",
      "--date=short",
    ]),
    git(repoRoot, [
      "for-each-ref",
      "--format=%(objectname)%09%(refname:short)",
      "refs/heads",
      "refs/remotes",
      "refs/tags",
    ]),
    git(repoRoot, ["branch", "--show-current"], { allowFailure: true }),
  ]);

  const parsedWorktrees = parseWorktreePorcelain(worktreeOutput);
  const worktrees: WorktreeInfo[] = [];
  for (const [index, worktree] of parsedWorktrees.entries()) {
    const changes = worktree.bare
      ? []
      : parseStatusPorcelainZ(await gitBuffer(worktree.path, ["status", "--porcelain=v1", "-z"]));
    worktrees.push({
      ...worktree,
      isMain: index === 0,
      changes,
    });
  }

  const worktreeByBranch = new Map<string, WorktreeInfo>();
  for (const worktree of worktrees) {
    if (worktree.branch) {
      worktreeByBranch.set(worktree.branch, worktree);
    }
  }

  const branches: BranchInfo[] = parseBranchLines(branchOutput).map((branch) => {
    const worktree = worktreeByBranch.get(branch.name);
    return {
      name: branch.name,
      head: branch.head,
      current: branch.current,
      worktreePath: worktree?.path ?? null,
      dirtyCount: worktree ? uniqueChangeCount(worktree) : 0,
    };
  });

  const refsByHash = new Map<string, string[]>();
  for (const line of refOutput.split("\n")) {
    if (!line) {
      continue;
    }
    const [hash, ref] = line.split("\t");
    const list = refsByHash.get(hash) ?? [];
    list.push(ref);
    refsByHash.set(hash, list);
  }

  const commits: CommitInfo[] = parseCommitLines(commitOutput).map((commit) => ({
    ...commit,
    refs: refsByHash.get(commit.hash) ?? [],
  }));

  return {
    root: repoRoot,
    currentBranch: currentBranch.trim() || null,
    branches,
    worktrees,
    commits,
  };
}

export async function readGitBlob(
  worktreePath: string,
  spec: string,
): Promise<string> {
  return git(worktreePath, ["show", spec]);
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function uniqueChangeCount(worktree: WorktreeInfo): number {
  return new Set(worktree.changes.map((change) => change.path)).size;
}
