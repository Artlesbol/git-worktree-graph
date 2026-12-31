import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION as v, parseWebviewMessage } from "../src/protocol/messages";

describe("parseWebviewMessage", () => {
  it("accepts valid and rejects bad messages", () => {
    expect(parseWebviewMessage({ v, type: "ready" })).not.toBeNull();
    expect(parseWebviewMessage({ v, type: "commitFiles", hash: "abcdef1" })).not.toBeNull();
    expect(parseWebviewMessage({ v, type: "commitFiles", hash: "--evil" })).toBeNull();
    expect(parseWebviewMessage({ v: 99, type: "ready" })).toBeNull();
    expect(parseWebviewMessage({ v, type: "nope" })).toBeNull();
    expect(parseWebviewMessage(null)).toBeNull();
  });
});
