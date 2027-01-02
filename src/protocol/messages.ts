import type { Branch, ChangeArea, CommitPeople, DiffPreview, FileChange, FileLineStats, GraphRow } from "../core/model/types";

export const PROTOCOL_VERSION = 1;
export const COMMIT_FILE_PAGE_SIZE = 60;
export const MAX_COLUMN_WIDTH = 4096;

// Commit message fills the remaining space at any window width.
export type ColumnWidths = Partial<Record<"graph" | "author" | "date" | "commit", number>>;

export function isColumnWidths(value: unknown): value is ColumnWidths {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    Object.entries(value).every(([key, width]) => ["graph", "author", "date", "commit"].includes(key) &&
      Number.isInteger(width) && width > 0 && width <= MAX_COLUMN_WIDTH);
}

export interface WorktreeSummary {
  path: string;
  name: string;
  branch: string | null;
  head: string;
  dirty: number;
  ahead: number;
  behind: number;
  isMain: boolean;
  locked: boolean;
  prunable: boolean;
  hasAgents: boolean;
  merging?: boolean;
  conflicts?: boolean;
}

export type GraphBranch = Pick<Branch, "name" | "kind" | "worktreePath">;

export interface BranchPreferences {
  followed: string[];
  followedOnly: boolean;
  showRemote: boolean;
}

export const DEFAULT_BRANCH_PREFERENCES: BranchPreferences = { followed: [], followedOnly: false, showRemote: true };

export function branchKey(branch: Pick<GraphBranch, "name" | "kind">): string {
  return `${branch.kind}:${branch.name}`;
}

export interface GraphFocus {
  hash: string;
  label: string;
  worktreePath?: string;
}

export interface CommitFile {
  status: string;
  path: string;
  origPath?: string;
  stats?: FileLineStats;
}

export interface WorktreeChangePage {
  path: string;
  changes: FileChange[];
  total: number;
}

export type ChangeTarget =
  | { kind: "commit"; hash: string; path: string; worktreePath?: string }
  | { kind: "worktree"; worktreePath: string; path: string; area: ChangeArea };

/** Host -> Webview */
export type HostMessage =
  | {
      v: number;
      type: "state";
      /** Older extension hosts may still send v1 state during an in-place update. */
      repositories?: { root: string; name: string }[];
      repositoryRoot?: string;
      worktrees: WorktreeSummary[];
      branches?: GraphBranch[];
      branchPreferences?: BranchPreferences;
      /** branch name -> worktree path */
      branchWorktrees: Record<string, string>;
      rows: GraphRow[];
      laneCount: number;
      hasMore: boolean;
      focusHash?: string;
      focus?: GraphFocus;
      focusedChanges?: WorktreeChangePage;
      historyLabel?: string;
      cachePageBytes?: number;
      position?: {
        repositoryRoot: string;
        top: number;
        selection: { hash: string; worktreePath?: string; commitWorktreePath?: string } | null;
      };
    }
  | { v: number; type: "columnWidths"; widths: ColumnWidths }
  | { v: number; type: "branchPreferences"; repositoryRoot: string; preferences: BranchPreferences }
  | { v: number; type: "focus"; repositoryRoot: string; focus: GraphFocus; focusedChanges?: WorktreeChangePage }
  | {
      v: number; type: "commitFiles"; hash: string; files: CommitFile[];
      repositoryRoot?: string; offset?: number; total?: number; prefetched?: boolean; message?: string; people?: CommitPeople;
    }
  | ({ v: number; type: "worktreeChanges" } & WorktreeChangePage)
  | { v: number; type: "fileDiff"; request: number; preview?: DiffPreview; error?: string }
  | { v: number; type: "error"; message: string };

/** Webview -> Host */
export type WebviewMessage =
  | { v: number; type: "ready" }
  | { v: number; type: "setColumnWidths"; widths: ColumnWidths }
  | { v: number; type: "refresh" }
  | { v: number; type: "selectRepository"; path: string }
  | { v: number; type: "loadMore" }
  | { v: number; type: "commitFiles"; hash: string; offset?: number }
  | { v: number; type: "prefetchCommit"; hash: string }
  | { v: number; type: "copyCommitId"; hash: string }
  | { v: number; type: "fileDiff"; request: number; target: ChangeTarget }
  | { v: number; type: "openChangedFile" | "openFileDiff"; target: ChangeTarget }
  | { v: number; type: "openCommitFile"; hash: string; file: CommitFile }
  | { v: number; type: "revealWorktree"; path: string }
  | { v: number; type: "focusWorktree"; path: string }
  | { v: number; type: "focusBranch" | "toggleFollowBranch" | "copyBranchName"; name: string; kind: Branch["kind"] }
  | { v: number; type: "setFollowedOnly" | "setShowRemote"; enabled: boolean }
  | { v: number; type: "showAllBranches" }
  | { v: number; type: "mergeBranch" }
  | { v: number; type: "mergeTo"; name: string; kind: Branch["kind"]; targetPath?: string }
  | { v: number; type: "mergeIntoWorktree" | "finishMerge" | "abortMerge"; path: string }
  | { v: number; type: "worktreeChanges"; path: string }
  | { v: number; type: "openWorktreeChange"; path: string; changePath: string; area: ChangeArea }
  | { v: number; type: "openWorktreeWindow"; path: string };

const WEBVIEW_TYPES = new Set([
  "ready",
  "setColumnWidths",
  "refresh",
  "selectRepository",
  "loadMore",
  "commitFiles",
  "prefetchCommit",
  "copyCommitId",
  "copyBranchName",
  "fileDiff",
  "openChangedFile",
  "openFileDiff",
  "openCommitFile",
  "revealWorktree",
  "focusWorktree",
  "focusBranch",
  "toggleFollowBranch",
  "setFollowedOnly",
  "setShowRemote",
  "showAllBranches",
  "mergeBranch",
  "mergeTo",
  "mergeIntoWorktree",
  "finishMerge",
  "abortMerge",
  "worktreeChanges",
  "openWorktreeChange",
  "openWorktreeWindow",
]);

const hashPattern = /^[0-9a-f]{7,64}$/;
const changeAreas = ["staged", "unstaged", "untracked", "conflict"];

function isChangeTarget(value: unknown): value is ChangeTarget {
  if (typeof value !== "object" || value === null) return false;
  const target = value as Record<string, unknown>;
  if (typeof target.path !== "string" || !target.path) return false;
  if (target.kind === "commit") return typeof target.hash === "string" && hashPattern.test(target.hash) &&
    (target.worktreePath === undefined || (typeof target.worktreePath === "string" && Boolean(target.worktreePath)));
  return target.kind === "worktree" && typeof target.worktreePath === "string" && Boolean(target.worktreePath) &&
    typeof target.area === "string" && changeAreas.includes(target.area);
}

/** Runtime validation for untrusted webview messages. */
export function parseWebviewMessage(value: unknown): WebviewMessage | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const m = value as Record<string, unknown>;
  if (m.v !== PROTOCOL_VERSION || typeof m.type !== "string" || !WEBVIEW_TYPES.has(m.type)) {
    return null;
  }
  if (m.type === "setColumnWidths" && !isColumnWidths(m.widths)) return null;
  if (["commitFiles", "prefetchCommit", "openCommitFile"].includes(m.type) &&
    (typeof m.hash !== "string" || !hashPattern.test(m.hash))) {
    return null;
  }
  if (m.type === "copyCommitId" &&
    (typeof m.hash !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(m.hash))) return null;
  if (["fileDiff", "openChangedFile", "openFileDiff"].includes(m.type) && !isChangeTarget(m.target)) return null;
  if (m.type === "fileDiff" && (typeof m.request !== "number" || !Number.isSafeInteger(m.request) || m.request < 1)) return null;
  if (m.type === "commitFiles" && m.offset !== undefined &&
    (typeof m.offset !== "number" || !Number.isSafeInteger(m.offset) || m.offset < 0)) {
    return null;
  }
  if (["revealWorktree", "openWorktreeWindow", "selectRepository", "focusWorktree",
    "worktreeChanges", "openWorktreeChange", "mergeIntoWorktree", "finishMerge", "abortMerge"].includes(m.type) && (typeof m.path !== "string" || !m.path)) {
    return null;
  }
  if (["focusBranch", "toggleFollowBranch", "copyBranchName", "mergeTo"].includes(m.type) &&
    (typeof m.name !== "string" || !m.name || (m.kind !== "local" && m.kind !== "remote"))) {
    return null;
  }
  if (m.type === "mergeTo" && m.targetPath !== undefined &&
    (typeof m.targetPath !== "string" || !m.targetPath)) return null;
  if ((m.type === "setFollowedOnly" || m.type === "setShowRemote") && typeof m.enabled !== "boolean") return null;
  if (m.type === "openWorktreeChange" && (
    typeof m.changePath !== "string" || !m.changePath ||
    typeof m.area !== "string" || !changeAreas.includes(m.area)
  )) {
    return null;
  }
  if (m.type === "openCommitFile" && (typeof m.file !== "object" || m.file === null)) {
    return null;
  }
  return m as unknown as WebviewMessage;
}
