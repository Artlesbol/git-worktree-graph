import { describe, expect, it } from "vitest";
import { GitRunner } from "../src/core";
import { cleanup, git, makeRepo, write } from "./helpers";
import { layoutGraph, loadCommitDetails, loadGraph } from "../src/core/services/graph";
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

  it("keeps a newer diverging branch distinct from the trunk through the join", () => {
    const page = layoutGraph([c("feature", "feature-parent"), c("main", "base"),
      c("feature-parent", "base"), c("base")], [], "main");
    const [feature, main, featureParent, base] = page.rows;
    expect(feature.color).not.toBe(main.color);
    expect(featureParent.color).toBe(feature.color);
    expect(featureParent.edges.find((edge) => edge.kind === "out")?.color).toBe(feature.color);
    expect(base.color).toBe(main.color);
    expect(base.lane).toBe(main.lane);
  });

  it("marks commits that are worktree HEADs", () => {
    const wt = { path: "/w", head: "a" } as never;
    const page = layoutGraph([c("b", "a"), c("a")], [wt]);
    expect(page.rows[1].worktreeHeads).toEqual(["/w"]);
  });
});

describe("focused graph history", () => {
  it("starts from an older branch tip outside the visible page", async () => {
    const root = makeRepo();
    try {
      const oldTip = git(root, "rev-parse", "HEAD").trim();
      git(root, "branch", "older");
      write(root, "README.md", "new content");
      git(root, "commit", "-qam", "new main tip");
      const runner = new GitRunner();
      const page = await loadGraph(runner, root, [], 1);
      expect(page.hasMore).toBe(true);
      expect(page.rows[0].commit.hash).not.toBe(oldTip);
      const focused = await loadGraph(runner, root, [], 1, oldTip);
      expect(focused.rows[0].commit.hash).toBe(oldTip);
      expect(focused.rows[0].commit.refs).toContainEqual({ kind: "branch", name: "older" });
    } finally {
      cleanup(root);
    }
  });
});

describe("branch filters", () => {
  it("follows the union of selected histories and excludes remote-only tips when hidden", async () => {
    const root = makeRepo();
    try {
      const commitOn = (branch: string) => {
        git(root, "switch", "-qc", branch, "main");
        write(root, `${branch}.txt`);
        git(root, "add", ".");
        git(root, "commit", "-qm", branch);
        return git(root, "rev-parse", "HEAD").trim();
      };
      const first = commitOn("first");
      const second = commitOn("second");
      const remote = commitOn("remote-only");
      git(root, "update-ref", "refs/remotes/origin/remote-only", remote);
      git(root, "switch", "-q", "main");
      git(root, "branch", "-D", "remote-only");
      const runner = new GitRunner();

      const all = await loadGraph(runner, root, [], 30);
      expect(all.rows.map((row) => row.commit.hash)).toContain(remote);
      const local = await loadGraph(runner, root, [], 30, undefined, { showRemote: false });
      expect(local.rows.map((row) => row.commit.hash)).not.toContain(remote);
      const both = await loadGraph(runner, root, [], 30, undefined, { branchTips: [first, second] });
      expect(both.rows.map((row) => row.commit.hash)).toEqual(expect.arrayContaining([first, second]));
      expect(both.rows.flatMap((row) => row.commit.refs).some((ref) => ref.kind === "remote")).toBe(false);
      expect(await loadGraph(runner, root, [], 30, undefined, { branchTips: [] })).toMatchObject({ rows: [] });
    } finally {
      cleanup(root);
    }
  });
});

describe("commit details", () => {
  it("loads the complete multiline commit message with the changed files", async () => {
    const root = makeRepo();
    try {
      write(root, "file name.txt", "contents");
      git(root, "add", ".");
      git(root, "commit", "-qm", "Subject line", "-m", "First body line\nSecond body line.", "-m", "Another paragraph.");
      const hash = git(root, "rev-parse", "HEAD").trim();
      expect(await loadCommitDetails(new GitRunner(), root, hash)).toEqual({
        message: "Subject line\n\nFirst body line\nSecond body line.\n\nAnother paragraph.",
        files: [{ status: "A", path: "file name.txt" }],
      });
    } finally {
      cleanup(root);
    }
  });
});
