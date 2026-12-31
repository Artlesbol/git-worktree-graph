export type ChangeKind = "staged" | "unstaged" | "untracked" | "conflict";

export interface FileChange {
  path: string;
  origPath?: string;
  kind: ChangeKind;
  status: string;
}

export interface WorktreeInfo {
  path: string;
  head: string;
  branch: string | null;
  detached: boolean;
  locked: boolean;
  prunable: boolean;
  bare: boolean;
  isMain: boolean;
  changes: FileChange[];
}

export interface BranchInfo {
  name: string;
  head: string;
  current: boolean;
  worktreePath: string | null;
  dirtyCount: number;
}

export interface CommitInfo {
  hash: string;
  parents: string[];
  author: string;
  date: string;
  subject: string;
  refs: string[];
}

export interface RepoSnapshot {
  root: string;
  currentBranch: string | null;
  branches: BranchInfo[];
  worktrees: WorktreeInfo[];
  commits: CommitInfo[];
}
