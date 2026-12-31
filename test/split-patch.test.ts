import { describe, expect, it } from "vitest";
import { changedPatchLines, splitPatch } from "../src/webview/splitPatch";

describe("side-by-side patch", () => {
  it("aligns unequal edit blocks without losing either side's line numbers", () => {
    expect(splitPatch(["@@ -7,3 +10,4 @@", " same", "-old", "+new", "+another", " end"])).toEqual([
      { kind: "meta", text: "@@ -7,3 +10,4 @@", hunk: true },
      { kind: "pair", before: { number: 7, text: "same" }, after: { number: 10, text: "same" } },
      { kind: "pair", before: { number: 8, text: "old", change: "removed" }, after: { number: 11, text: "new", change: "added" } },
      { kind: "pair", before: undefined, after: { number: 12, text: "another", change: "added" } },
      { kind: "pair", before: { number: 9, text: "end" }, after: { number: 13, text: "end" } },
    ]);
  });

  it("counts and renders changed code without presenting patch metadata", () => {
    const patch = changedPatchLines([
      "diff --git a/file b/file", "index 1111..2222 100644", "--- a/file", "+++ b/file",
      "@@ -20,2 +20,2 @@", " same", "-old", "+new",
    ]);
    expect(patch.changes.map((line) => line.text)).toEqual(["-old", "+new"]);
    expect(patch).toMatchObject({ added: 1, removed: 1, combined: false });
  });

  it("keeps no-newline annotations without splitting replacement lines", () => {
    const [header, change, note] = splitPatch(["@@ -1 +1 @@", "-before", "\\ No newline at end of file", "+after"]);
    expect(header.kind).toBe("meta");
    expect(change).toMatchObject({ before: { text: "before" }, after: { text: "after" } });
    expect(note).toEqual({ kind: "meta", text: "\\ No newline at end of file" });
  });
});
