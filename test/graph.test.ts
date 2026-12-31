import { describe, expect, it } from "vitest";
import { layoutGraph } from "../src/core/services/graph";
import { Commit } from "../src/core/model/types";

const c = (hash: string, ...parents: string[]): Commit => ({
  hash,
  parents,
  author: "a",
  date: "",
  subject: hash,
  refs: [],
});

describe("layoutGraph", () => {
  it("keeps a linear history in one lane", () => {
    const page = layoutGraph([c("c", "b"), c("b", "a"), c("a")]);
    expect(page.rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(page.laneCount).toBe(1);
  });

  it("forks a second lane for a merge and joins it back", () => {
    // m merges b (first parent) and f; both descend from a
    const page = layoutGraph([c("m", "b", "f"), c("f", "a"), c("b", "a"), c("a")]);
    const lanes = Object.fromEntries(page.rows.map((r) => [r.commit.hash, r.lane]));
    expect(lanes).toEqual({ m: 0, f: 1, b: 0, a: 1 });
    expect(page.laneCount).toBe(2);
    const bRow = page.rows[2];
    expect(bRow.edges.find((e) => e.kind === "out")).toMatchObject({ from: 0, to: 1 });
  });

  it("marks commits that are worktree HEADs", () => {
    const wt = { path: "/w", head: "a" } as never;
    const page = layoutGraph([c("b", "a"), c("a")], [wt]);
    expect(page.rows[1].worktreeHeads).toEqual(["/w"]);
  });
});
