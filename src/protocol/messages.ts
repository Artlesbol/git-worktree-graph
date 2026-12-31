import type { GraphRow } from "../core/model/types";

export const PROTOCOL_VERSION = 1;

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
}

export interface CommitFile {
  status: string;
  path: string;
  origPath?: string;
}

/** Host -> Webview */
export type HostMessage =
  | {
      v: number;
      type: "state";
      /** Older extension hosts may still send v1 state during an in-place update. */
      repositories?: { root: string; name: string }[];
      repositoryRoot?: string;
      worktrees: WorktreeSummary[];
      /** branch name -> worktree path */
      branchWorktrees: Record<string, string>;
      rows: GraphRow[];
      laneCount: number;
      hasMore: boolean;
      focusHash?: string;
    }
  | { v: number; type: "commitFiles"; hash: string; files: CommitFile[] }
  | { v: number; type: "error"; message: string };

/** Webview -> Host */
export type WebviewMessage =
  | { v: number; type: "ready" }
  | { v: number; type: "refresh" }
  | { v: number; type: "selectRepository"; path: string }
  | { v: number; type: "loadMore" }
  | { v: number; type: "commitFiles"; hash: string }
  | { v: number; type: "openCommitFile"; hash: string; file: CommitFile }
  | { v: number; type: "revealWorktree"; path: string }
  | { v: number; type: "openWorktreeWindow"; path: string };

const WEBVIEW_TYPES = new Set([
  "ready",
  "refresh",
  "selectRepository",
  "loadMore",
  "commitFiles",
  "openCommitFile",
  "revealWorktree",
  "openWorktreeWindow",
]);

/** Runtime validation for untrusted webview messages. */
export function parseWebviewMessage(value: unknown): WebviewMessage | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const m = value as Record<string, unknown>;
  if (m.v !== PROTOCOL_VERSION || typeof m.type !== "string" || !WEBVIEW_TYPES.has(m.type)) {
    return null;
  }
  if ((m.type === "commitFiles" || m.type === "openCommitFile") && !/^[0-9a-f]{7,64}$/.test(String(m.hash))) {
    return null;
  }
  if ((m.type === "revealWorktree" || m.type === "openWorktreeWindow" || m.type === "selectRepository") && typeof m.path !== "string") {
    return null;
  }
  if (m.type === "openCommitFile" && (typeof m.file !== "object" || m.file === null)) {
    return null;
  }
  return m as unknown as WebviewMessage;
}
