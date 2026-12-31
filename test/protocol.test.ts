import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION as v, parseWebviewMessage } from "../src/protocol/messages";

describe("parseWebviewMessage", () => {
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

  it("accepts valid and rejects bad messages", () => {
    expect(parseWebviewMessage({ v, type: "ready" })).not.toBeNull();
    expect(parseWebviewMessage({ v, type: "commitFiles", hash: "abcdef1" })).not.toBeNull();
    expect(parseWebviewMessage({ v, type: "commitFiles", hash: "--evil" })).toBeNull();
    expect(parseWebviewMessage({ v: 99, type: "ready" })).toBeNull();
    expect(parseWebviewMessage({ v, type: "nope" })).toBeNull();
    expect(parseWebviewMessage(null)).toBeNull();
  });
});
