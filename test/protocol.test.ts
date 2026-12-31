import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION as v, parseWebviewMessage } from "../src/protocol/messages";

describe("parseWebviewMessage", () => {
  it("validates the optional checkout for a file opened from commit details", () => {
    const target = { kind: "commit", hash: "a".repeat(40), path: "src/index.ts" };
    const message = { v, type: "openChangedFile", target };
    expect(parseWebviewMessage(message)).toEqual(message);
    const linked = { ...message, target: { ...target, worktreePath: "/linked" } };
    expect(parseWebviewMessage(linked)).toEqual(linked);
    for (const worktreePath of ["", null, 123]) {
      expect(parseWebviewMessage({ ...message, target: { ...target, worktreePath } })).toBeNull();
    }
  });

  it("keeps the exact local or remote branch name in a copy request", () => {
    const message = { v, type: "copyBranchName", kind: "local", name: "feat/嵌套/topic" };
    expect(parseWebviewMessage(message)).toEqual(message);
    const remote = { ...message, kind: "remote", name: "origin/feat/嵌套/topic" };
    expect(parseWebviewMessage(remote)).toEqual(remote);
    expect(parseWebviewMessage({ ...message, kind: "tag" })).toBeNull();
    for (const name of ["", null, 123, undefined]) {
      expect(parseWebviewMessage({ ...message, name })).toBeNull();
    }
  });

  it("only accepts bounded pixel widths for known fixed columns", () => {
    const message = { v, type: "setColumnWidths", widths: { graph: 150, date: 98 } };
    expect(parseWebviewMessage(message)).toEqual(message);
    expect(parseWebviewMessage({ ...message, widths: {} })).not.toBeNull();
    for (const widths of [null, [], { graph: "50px" }, { date: -1 }, { author: 5.5 }, { commit: 4097 }, { message: 450 }]) {
      expect(parseWebviewMessage({ ...message, widths })).toBeNull();
    }
  });

  it("accepts a branch jump without a worktree path", () => {
    const message = { v, type: "focusBranch", name: "feat/prefill-prologue", kind: "local" };
    expect(parseWebviewMessage(message)).toEqual(message);
    expect(parseWebviewMessage({ ...message, kind: "tag" })).toBeNull();
    expect(parseWebviewMessage({ v, type: "focusWorktree" })).toBeNull();
  });

  it("validates file page offsets and merge worktree paths", () => {
    const request = { v, type: "commitFiles", hash: "abcdef1", offset: 60 };
    expect(parseWebviewMessage(request)).toEqual(request);
    expect(parseWebviewMessage({ ...request, offset: -1 })).toBeNull();
    expect(parseWebviewMessage({ ...request, offset: 1.5 })).toBeNull();
    expect(parseWebviewMessage({ v, type: "mergeIntoWorktree", path: "/checkout" })).not.toBeNull();
    expect(parseWebviewMessage({ v, type: "abortMerge" })).toBeNull();
  });

  it("validates inline diff references, branch filters and directional merges", () => {
    const target = { kind: "worktree", worktreePath: "/checkout", path: "file.txt", area: "unstaged" };
    expect(parseWebviewMessage({ v, type: "fileDiff", request: 1, target })).not.toBeNull();
    expect(parseWebviewMessage({ v, type: "fileDiff", request: 0, target })).toBeNull();
    expect(parseWebviewMessage({ v, type: "openChangedFile", target: { ...target, area: "invalid" } })).toBeNull();
    expect(parseWebviewMessage({ v, type: "toggleFollowBranch", name: "topic", kind: "local" })).not.toBeNull();
    expect(parseWebviewMessage({ v, type: "setShowRemote", enabled: "false" })).toBeNull();
    expect(parseWebviewMessage({ v, type: "copyCommitId", hash: "a".repeat(40) })).not.toBeNull();
    expect(parseWebviewMessage({ v, type: "copyCommitId", hash: "a".repeat(7) })).toBeNull();
    expect(parseWebviewMessage({ v, type: "mergeTo", name: "topic", kind: "local", targetPath: "/target" })).not.toBeNull();
  });

  it("accepts valid and rejects bad messages", () => {
    expect(parseWebviewMessage({ v, type: "ready" })).not.toBeNull();
    expect(parseWebviewMessage({ v, type: "commitFiles", hash: "abcdef1" })).not.toBeNull();
    expect(parseWebviewMessage({ v, type: "commitFiles", hash: "--evil" })).toBeNull();
    expect(parseWebviewMessage({ v: 99, type: "ready" })).toBeNull();
    expect(parseWebviewMessage({ v, type: "nope" })).toBeNull();
    expect(parseWebviewMessage(null)).toBeNull();
  });
});
