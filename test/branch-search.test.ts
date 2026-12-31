import { describe, expect, it } from "vitest";
import { findBranches } from "../src/webview/branchSearch";
import type { GraphBranch } from "../src/protocol/messages";

const branches: GraphBranch[] = [
  { name: "feat/qwen35-xaccel-1110", kind: "local", worktreePath: "/qwen" },
  { name: "origin/feat/qwen35-xaccel-1110", kind: "remote", worktreePath: null },
  { name: "opt/converge", kind: "local", worktreePath: "/converge" },
  { name: "main", kind: "local", worktreePath: "/main" },
];

describe("branch search", () => {
  it("prioritizes an exact match and finds words across branch separators", () => {
    expect(findBranches(branches, "feat/qwen35-xaccel-1110")[0]?.name).toBe(branches[0].name);
    expect(findBranches(branches, "QWEN 1110")[0]?.name).toBe(branches[0].name);
    expect(findBranches(branches, "origin xaccel").map((b) => b.name)).toEqual([branches[1].name]);
  });

  it("finds shorthand and transposed letters while respecting unrelated terms", () => {
    expect(findBranches(branches, "q35 xcl")[0]?.name).toBe(branches[0].name);
    expect(findBranches(branches, "convereg")[0]?.name).toBe(branches[2].name);
    expect(findBranches(branches, "converge nonexistent")).toEqual([]);
  });
});
