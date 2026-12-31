import { afterEach, describe, expect, it } from "vitest";
import { GitRunner, readDiffPreview } from "../src/core";
import { cleanup, git, makeRepo, write } from "./helpers";

const runner = new GitRunner();
const directories: string[] = [];
const repo = () => {
  const root = makeRepo();
  directories.push(root);
  return root;
};
afterEach(() => cleanup(...directories.splice(0)));

describe("inline diff preview", () => {
  it("uses the index for staged changes and the actual file for unstaged changes", async () => {
    const root = repo();
    write(root, "README.md", "staged line\n");
    git(root, "add", "README.md");
    write(root, "README.md", "working line\n");
    const staged = await readDiffPreview(runner, root, { path: "README.md", area: "staged", code: "M" });
    expect(staged.lines).toContain("+staged line");
    expect(staged.lines).not.toContain("+working line");
    const working = await readDiffPreview(runner, root, { path: "README.md", area: "unstaged", code: "M" });
    expect(working.lines).toContain("-staged line");
    expect(working.lines).toContain("+working line");
  });

  it("uses a literal historical path and previews an untracked file without changing the index", async () => {
    const root = repo();
    write(root, "historical [1].txt", "stored line\n");
    git(root, "add", ".");
    git(root, "commit", "-qm", "historical");
    const hash = git(root, "rev-parse", "HEAD").trim();
    write(root, "historical [1].txt", "current line\n");
    write(root, "new.txt", "untracked line\n");
    const historical = await readDiffPreview(runner, root, { hash, path: "historical [1].txt" });
    expect(historical.lines).toContain("+stored line");
    expect(historical.lines).not.toContain("+current line");
    const untracked = await readDiffPreview(runner, root, { path: "new.txt", area: "untracked", code: "?" });
    expect(untracked.lines).toContain("+untracked line");
    expect(git(root, "ls-files", "--", "new.txt")).toBe("");
  });

  it("bounds previews by line count and captured bytes", async () => {
    const root = repo();
    write(root, "lines.txt", Array.from({ length: 350 }, (_, i) => `line ${i}\n`).join(""));
    write(root, "long-line.txt", "x".repeat(100_000) + "\n");
    const lines = await readDiffPreview(runner, root, { path: "lines.txt", area: "untracked", code: "?" });
    const long = await readDiffPreview(runner, root, { path: "long-line.txt", area: "untracked", code: "?" });
    expect(lines.truncated).toBe(true);
    expect(lines.lines).toHaveLength(240);
    expect(long.truncated).toBe(true);
    expect(long.lines.join("\n").length).toBeLessThanOrEqual(48 * 1024);
  });
});
