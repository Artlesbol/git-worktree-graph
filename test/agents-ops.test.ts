import { afterEach, describe, expect, it } from "vitest";
import * as path from "node:path";
import { GitOps, GitRunner, RepoStore, loadGraph } from "../src/core";
import { cleanup, git, makeRepo, write } from "./helpers";

const dirs: string[] = [];
afterEach(() => cleanup(...dirs.splice(0)));
const track = (d: string) => (dirs.push(d), d);

describe("AGENTS.md discovery", () => {
  it("classifies tracked, untracked and ignored docs, incl. nested and in ignored worktrees", async () => {
    const root = track(makeRepo());
    write(root, "AGENTS.md", "root\n");
    write(root, "pkg/AGENTS.md", "nested\n");
    write(root, "pkg/sub/AGENTS.md", "untracked\n");
    write(root, "local/AGENTS.md", "ignored\n");
    write(root, "local/keep.txt", "k\n");
    write(root, ".gitignore", ".worktree/\nlocal/AGENTS.md\n");
    git(root, "add", "AGENTS.md", "pkg/AGENTS.md", ".gitignore", "local/keep.txt");
    git(root, "commit", "-qm", "agents");
    git(root, "worktree", "add", "-q", "-b", "f", path.join(root, ".worktree", "f"));
    write(path.join(root, ".worktree", "f"), "AGENTS.md", "changed\n");

    const store = new RepoStore(new GitRunner(), root);
    await store.refresh();
    const main = store.snapshot!.worktrees.find((w) => w.isMain)!;
    const state = Object.fromEntries(main.agents.map((a) => [a.relPath, a.state]));
    expect(state).toEqual({
      "AGENTS.md": "tracked",
      "pkg/AGENTS.md": "tracked",
      "pkg/sub/AGENTS.md": "untracked",
      "local/AGENTS.md": "ignored",
    });
    expect(main.agents.find((a) => a.relPath === "local/AGENTS.md")!.ignoreRule).toContain(
      "local/AGENTS.md",
    );
    expect(main.agents.find((a) => a.relPath === "pkg/AGENTS.md")!.scopeDir).toBe("pkg");

    const f = store.snapshot!.worktrees.find((w) => !w.isMain)!;
    expect(f.agents.find((a) => a.relPath === "AGENTS.md")!.diffVsMain).toBe("modified");
    expect(f.agents.find((a) => a.relPath === "pkg/AGENTS.md")!.diffVsMain).toBe("same");
  });
});

describe("status + ops + graph", () => {
  it("tracks status and supports stage/unstage/discard/commit", async () => {
    const root = track(makeRepo());
    const runner = new GitRunner();
    const ops = new GitOps(runner);
    const store = new RepoStore(runner, root);

    write(root, "README.md", "changed\n");
    write(root, "new.txt");
    await store.refresh();
    const kinds = () =>
      store.snapshot!.worktrees[0].status!.changes.map((c) => `${c.area}:${c.path}`).sort();
    expect(kinds()).toEqual(["unstaged:README.md", "untracked:new.txt"]);

    await ops.stage(root, ["README.md", "new.txt"]);
    await store.refreshWorktree(root);
    expect(kinds()).toEqual(["staged:README.md", "staged:new.txt"]);

    await ops.unstage(root, ["new.txt"]);
    await store.refreshWorktree(root);
    expect(kinds()).toEqual(["staged:README.md", "untracked:new.txt"]);

    const untracked = store.snapshot!.worktrees[0].status!.changes.find((c) => c.area === "untracked")!;
    await ops.discard(root, untracked);
    await ops.commit(root, "second");
    await store.refresh();
    expect(store.snapshot!.worktrees[0].status!.dirtyCount).toBe(0);
  });

  it("creates and removes worktrees; graph marks worktree heads", async () => {
    const root = track(makeRepo());
    const runner = new GitRunner();
    const ops = new GitOps(runner);
    const target = path.join(root, ".worktree", "x");
    await ops.addWorktree(root, target, { branch: "x", create: true });
    write(target, "x.txt");
    git(target, "add", "-A");
    git(target, "commit", "-qm", "on x");

    const store = new RepoStore(runner, root);
    await store.refresh();
    const page = await loadGraph(runner, root, store.snapshot!.worktrees, 50);
    expect(page.rows.map((r) => r.commit.subject)).toEqual(["on x", "init"]);
    expect(page.rows[0].worktreeHeads).toEqual([target]);
    expect(page.rows[0].commit.refs.map((r) => r.name)).toContain("x");

    await ops.removeWorktree(root, target);
    await store.refresh();
    expect(store.snapshot!.worktrees).toHaveLength(1);
  });
});
