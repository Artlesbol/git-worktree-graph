import { describe, expect, it } from "vitest";
import {
  parseCheckIgnore,
  parseLog,
  parseStatusV2,
  parseWorktreeList,
} from "../src/core/git/parsers";

describe("parseWorktreeList", () => {
  it("parses -z records incl. locked/prunable/detached/bare", () => {
    const out =
      "worktree /r\0HEAD aaa\0branch refs/heads/main\0\0" +
      "worktree /r/.worktree/a b\0HEAD bbb\0branch refs/heads/feat\0locked why\0\0" +
      "worktree /x\0HEAD ccc\0detached\0prunable gitdir file points to non-existent location\0\0" +
      "worktree /bare\0bare\0\0";
    const list = parseWorktreeList(out);
    expect(list.map((w) => w.path)).toEqual(["/r", "/r/.worktree/a b", "/x", "/bare"]);
    expect(list[0].branch).toBe("main");
    expect(list[1]).toMatchObject({ locked: true, lockReason: "why", branch: "feat" });
    expect(list[2]).toMatchObject({ detached: true, prunable: true, branch: null });
    expect(list[3].bare).toBe(true);
  });
});

describe("parseStatusV2", () => {
  it("handles branch header, ordinary, rename, untracked, conflict and odd names", () => {
    const out = [
      "# branch.oid abc",
      "# branch.head feat",
      "# branch.upstream origin/feat",
      "# branch.ab +2 -1",
      "1 MM N... 100644 100644 100644 h h with space.txt",
      "1 .M N... 100644 100644 100644 h h 中文.txt",
      "2 R. N... 100644 100644 100644 h h R100 new name.txt",
      "old name.txt",
      "u UU N... 100644 100644 100644 100644 h h h conflict.txt",
      "? new\nline.txt",
      "",
    ].join("\0");
    const s = parseStatusV2(out);
    expect(s).toMatchObject({ branchHead: "feat", upstream: "origin/feat", ahead: 2, behind: 1 });
    const key = s.changes.map((c) => `${c.area}:${c.code}:${c.path}`);
    expect(key).toEqual([
      "staged:M:with space.txt",
      "unstaged:M:with space.txt",
      "unstaged:M:中文.txt",
      "staged:R:new name.txt",
      "conflict:U:conflict.txt",
      "untracked:?:new\nline.txt",
    ]);
    expect(s.changes[3].origPath).toBe("old name.txt");
  });
});

describe("parseLog / parseCheckIgnore", () => {
  it("parses commits", () => {
    const out = "h1\x1fp1 p2\x1fme\x1f2020-01-01T00:00:00Z\x1fsubject\0h2\x1f\x1fme\x1f2020\x1froot\0";
    const c = parseLog(out, new Map([["h1", [{ name: "main", kind: "branch" }]]]));
    expect(c).toHaveLength(2);
    expect(c[0].parents).toEqual(["p1", "p2"]);
    expect(c[0].refs[0].name).toBe("main");
    expect(c[1].parents).toEqual([]);
  });
  it("parses check-ignore -v -z", () => {
    const m = parseCheckIgnore(".gitignore\x003\x00AGENTS.md\x00AGENTS.md\x00");
    expect(m.get("AGENTS.md")).toBe(".gitignore:3:AGENTS.md");
  });
});

import { parseNameStatusZ } from "../src/core/git/parsers";
describe("parseNameStatusZ", () => {
  it("handles modify, rename and add", () => {
    const out = "M\0a b.txt\0R100\0old.txt\0new.txt\0A\0c.txt\0";
    expect(parseNameStatusZ(out)).toEqual([
      { status: "M", path: "a b.txt" },
      { status: "R", origPath: "old.txt", path: "new.txt" },
      { status: "A", path: "c.txt" },
    ]);
  });
});
