import { afterEach, describe, expect, it } from "vitest";
import * as path from "node:path";
import { GitOps, GitRunner } from "../src/core";
import { readStatus } from "../src/core/services/discovery";
import { cleanup, git, makeRepo, tmpDir, write } from "./helpers";

const runner = new GitRunner();
const ops = new GitOps(runner);
const dirs: string[] = [];
const track = (dir: string) => (dirs.push(dir), dir);
const sha = (root: string, ref = "HEAD") => git(root, "rev-parse", ref).trim();
const source = (root: string, name = "feature") => ({ name, kind: "local" as const, tip: sha(root, name) });

afterEach(() => cleanup(...dirs.splice(0)));

function diverged(conflict: boolean) {
  const root = track(makeRepo());
  git(root, "switch", "-qc", "feature");
  write(root, conflict ? "README.md" : "feature.txt", "feature\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "feature");
  git(root, "switch", "-q", "main");
  write(root, "README.md", "target\n");
  git(root, "commit", "-qam", "target");
  return { root, head: sha(root), feature: source(root) };
}

describe("merging into a worktree", () => {
  it("moves only the selected linked worktree on a fast-forward", async () => {
    const root = track(makeRepo());
    const linked = path.join(track(tmpDir()), "integration");
    git(root, "worktree", "add", "-qb", "integration", linked);
    const head = sha(linked);
    write(root, "README.md", "new main\n");
    git(root, "commit", "-qam", "new main");
    const main = source(root, "main");
    expect(await ops.mergeBranch(linked, { branch: "integration", head }, main, "fastForward")).toBe("merged");
    expect(sha(linked)).toBe(main.tip);
    expect(sha(root)).toBe(main.tip);
    expect(git(linked, "symbolic-ref", "--short", "HEAD").trim()).toBe("integration");
    expect(await ops.mergeBranch(linked, { branch: "integration", head: main.tip }, main, "merge")).toBe("up-to-date");
  });

  it("rejects dirty and moved targets before creating a merge", async () => {
    const { root, head, feature } = diverged(false);
    write(root, "local.txt", "keep\n");
    await expect(ops.mergeBranch(root, { branch: "main", head }, feature, "merge")).rejects.toThrow("uncommitted changes");
    expect(sha(root)).toBe(head);
    await expect(ops.mergeBranch(root, { branch: "main", head: feature.tip }, feature, "merge")).rejects.toThrow("moved");
    expect((await readStatus(runner, root)).mergeHead).toBeUndefined();
  });

  it("rejects a divergent fast-forward and can create a two-parent merge", async () => {
    const { root, head, feature } = diverged(false);
    await expect(ops.mergeBranch(root, { branch: "main", head }, feature, "fastForward")).rejects.toThrow();
    expect(sha(root)).toBe(head);
    expect(await ops.mergeBranch(root, { branch: "main", head }, feature, "merge")).toBe("merged");
    expect(sha(root, "HEAD^1")).toBe(head);
    expect(sha(root, "HEAD^2")).toBe(feature.tip);
  });

  it("leaves conflicts for resolution and can abort or finish the pending merge", async () => {
    const { root, head, feature } = diverged(true);
    const target = { branch: "main", head };
    expect(await ops.mergeBranch(root, target, feature, "merge")).toBe("paused");
    const status = await readStatus(runner, root);
    expect(status.mergeHead).toBe(feature.tip);
    expect(status.changes).toContainEqual(expect.objectContaining({ path: "README.md", area: "conflict" }));
    await ops.abortMerge(root, "main", feature.tip);
    expect(sha(root)).toBe(head);
    expect((await readStatus(runner, root)).dirtyCount).toBe(0);

    expect(await ops.mergeBranch(root, target, feature, "merge")).toBe("paused");
    write(root, "README.md", "resolved\n");
    await ops.stage(root, ["README.md"]);
    await ops.finishMerge(root, "main", feature.tip);
    expect(sha(root, "HEAD^2")).toBe(feature.tip);
    expect((await readStatus(runner, root)).mergeHead).toBeUndefined();
  });
});
