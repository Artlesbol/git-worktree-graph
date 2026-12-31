export type ChangeArea = "staged" | "unstaged" | "untracked" | "conflict";

export interface FileChange {
  path: string;
  origPath?: string;
  area: ChangeArea;
  /** Single status letter for this area: M A D R C T U ? */
  code: string;
}

export interface DiffPreview {
  lines: string[];
  truncated: boolean;
  binary: boolean;
}

export type FileLineStats = { added: number; removed: number } | "binary";

export interface CommitIdentity {
  name: string;
  email: string;
  date: string;
}

export interface CommitPeople {
  author: CommitIdentity;
  committer: CommitIdentity;
}

export interface WorktreeStatus {
  changes: FileChange[];
  /** Number of distinct dirty paths. */
  dirtyCount: number;
  mergeHead?: string;
  upstream: string | null;
  ahead: number;
  behind: number;
}

export type AgentsState = "tracked" | "untracked" | "ignored";
export type AgentsDiff = "same" | "modified" | "missing";

export interface AgentsDoc {
  /** Path relative to worktree root, posix separators. */
  relPath: string;
  absPath: string;
  worktreePath: string;
  /** Directory (relative, "" = root) whose files this document governs. */
  scopeDir: string;
  state: AgentsState;
  /** For ignored docs: the rule that ignores it (git check-ignore -v). */
  ignoreRule?: string;
  /** Comparison against the main worktree's copy. Undefined for the main worktree itself. */
  diffVsMain?: AgentsDiff;
}

export interface Worktree {
  path: string;
  head: string;
  branch: string | null;
  detached: boolean;
  locked: boolean;
  lockReason?: string;
  prunable: boolean;
  prunableReason?: string;
  bare: boolean;
  isMain: boolean;
  status: WorktreeStatus | null;
  agents: AgentsDoc[];
}

export interface Branch {
  name: string;
  kind: "local" | "remote";
  tip: string;
  upstream: string | null;
  /** Worktree that has this (local) branch checked out. */
  worktreePath: string | null;
}

export interface Repo {
  /** Main worktree root (or bare repo dir). */
  root: string;
  commonDir: string;
  worktrees: Worktree[];
  branches: Branch[];
}

export interface CommitRef {
  name: string;
  kind: "branch" | "remote" | "tag" | "head";
}

export interface Commit {
  hash: string;
  parents: string[];
  author: string;
  date: string;
  subject: string;
  refs: CommitRef[];
}

export interface GraphEdge {
  from: number;
  to: number;
  kind: "pass" | "in" | "out";
  color: number;
}

export interface GraphRow {
  commit: Commit;
  lane: number;
  color: number;
  edges: GraphEdge[];
  /** Worktree paths whose HEAD is exactly this commit. */
  worktreeHeads: string[];
}

export interface GraphPage {
  rows: GraphRow[];
  laneCount: number;
  hasMore: boolean;
}
