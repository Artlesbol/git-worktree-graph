import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { GitRunner, RepoStore } from "../src/core";
import { nestedRepoCandidates, workspaceGitMarkers } from "../src/core/services/discovery";
import { cleanup, git, makeRepo, tmpDir, write } from "./helpers";

const dirs: string[] = [];
afterEach(() => {
  cleanup(...dirs.splice(0));
});
const track = (d: string) => (dirs.push(d), d);

const names = (s: RepoStore) =>
  s.snapshot!.worktrees.map((w) => [path.basename(w.path), w.branch]).sort();

function childRepo(parent: string, relative: string): string {
  const root = path.join(parent, relative);
  write(root, "file.txt", "initial");
  git(root, "init", "-q", "-b", "main");
  git(root, "add", ".");
  git(root, "commit", "-qm", "initial");
  return root;
}

describe("worktree discovery", () => {
  it("finds worktrees in a gitignored .worktree dir and outside the repo", async () => {
    const root = track(makeRepo());
    write(root, ".gitignore", ".worktree/\n");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "ignore");
    git(root, "worktree", "add", "-q", "-b", "inner", path.join(root, ".worktree", "inner"));
    const outside = track(tmpDir());
    git(root, "worktree", "add", "-q", "-b", "outer", path.join(outside, "outer"));

    const store = new RepoStore(new GitRunner(), root);
    await store.refresh();
    const snap = store.snapshot!;
    expect(snap.worktrees).toHaveLength(3);
    expect(snap.worktrees.find((w) => w.isMain)!.path).toBe(root);
    expect(snap.branches.find((b) => b.name === "inner")!.worktreePath).toBe(
      path.join(root, ".worktree", "inner"),
    );
    expect(snap.branches.find((b) => b.name === "outer")!.worktreePath).toBe(
      path.join(outside, "outer"),
    );
    expect(snap.branches.find((b) => b.name === "main")!.worktreePath).toBe(root);
  });

  it("resolves the same repo when started from inside a linked worktree", async () => {
    const root = track(makeRepo());
    git(root, "worktree", "add", "-q", "-b", "f", path.join(root, ".worktree", "f"));
    const store = new RepoStore(new GitRunner(), path.join(root, ".worktree", "f"));
    await store.refresh();
    expect(store.snapshot!.root).toBe(root);
    expect(names(store)).toEqual(
      [
        ["f", "f"],
        [path.basename(root), "main"],
      ].sort(),
    );
  });

  it("reports detached, locked and prunable worktrees", async () => {
    const root = track(makeRepo());
    const a = path.join(root, ".worktree", "a");
    const b = path.join(root, ".worktree", "b");
    git(root, "worktree", "add", "-q", "--detach", a);
    git(root, "worktree", "add", "-q", "-b", "b", b);
    git(root, "worktree", "lock", b);
    git(root, "worktree", "add", "-q", "-b", "gone", path.join(root, ".worktree", "gone"));
    fs.rmSync(path.join(root, ".worktree", "gone"), { recursive: true });

    const store = new RepoStore(new GitRunner(), root);
    await store.refresh();
    const by = (n: string) => store.snapshot!.worktrees.find((w) => path.basename(w.path) === n)!;
    expect(by("a")).toMatchObject({ detached: true, branch: null });
    expect(by("b").locked).toBe(true);
    expect(by("gone").prunable).toBe(true);
    expect(by("gone").status).toBeNull();
  });

  it("handles symlinked paths by realpath", async () => {
    const root = track(makeRepo());
    const link = path.join(tmpDir(), "link");
    track(path.dirname(link));
    fs.symlinkSync(root, link);
    const store = new RepoStore(new GitRunner(), link);
    await store.refresh();
    expect(store.snapshot!.root).toBe(root);
    expect(store.snapshot!.worktrees).toHaveLength(1);
  });

  it("discovers submodules, nested repositories and their own changes", async () => {
    const root = track(makeRepo());
    const source = track(makeRepo());
    git(root, "-c", "protocol.file.allow=always", "submodule", "add", "-q", source, "module");
    git(root, "add", "-A");
    git(root, "commit", "-qm", "add module");
    const nested = childRepo(root, "nested");
    write(nested, "file.txt", "changed");
    write(path.join(root, "module"), "README.md", "module change");
    const store = new RepoStore(new GitRunner(), root, true);
    await store.refresh();
    expect(store.repositories.map((r) => r.root).sort()).toEqual([root, path.join(root, "module"), nested].sort());
    expect(store.repoForWorktree(nested)?.worktrees[0].status?.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "file.txt", area: "unstaged" }),
    ]));
    expect(store.repoForWorktree(path.join(root, "module"))?.worktrees[0].status?.dirtyCount).toBe(1);
    store.selectRepository(nested);
    expect(store.snapshot?.root).toBe(nested);
    write(nested, "file.txt", "another change");
    await store.refreshWorktree(nested);
    expect(store.snapshot?.worktrees[0].status?.dirtyCount).toBe(1);
    await store.refresh();
    expect(store.snapshot?.root).toBe(nested);
  });

  it("finds independent repositories below ordinary and ignored directories", async () => {
    const root = track(makeRepo());
    write(root, ".gitignore", "ignored/\n.worktree/\n");
    write(root, "projects/team/notes.txt");
    const nested = childRepo(root, "projects/team/one");
    const ignored = childRepo(root, "ignored/team/two words");
    const linked = path.join(root, ".worktree", "side");
    git(ignored, "worktree", "add", "-q", "-b", "side", linked);
    write(linked, "file.txt", "modified");
    write(nested, "new.txt");
    const store = new RepoStore(new GitRunner(), root, true);
    await store.refresh();
    expect(store.repositories.map((r) => r.root).sort()).toEqual([root, nested, ignored].sort());
    expect(store.repoForWorktree(linked)?.root).toBe(ignored);
    expect(store.findWorktree(linked)?.status?.changes).toMatchObject([{ path: "file.txt", area: "unstaged" }]);
    expect(store.findWorktree(nested)?.status?.changes).toMatchObject([{ path: "new.txt", area: "untracked" }]);
    expect(store.allWorktrees).toHaveLength(4);
  });

  it("finds repositories with parent-tracked files and avoids large output trees", async () => {
    const root = track(makeRepo());
    write(root, "tracked/files/notes.txt");
    git(root, "add", "tracked");
    const tracked = childRepo(root, "tracked/files");
    const nested = childRepo(root, "group [dev]/service");
    for (let i = 0; i < 257; i++) write(root, `results/${i}/log.txt`);
    write(root, "results/0/nested/.git", "invalid");
    write(root, "node_modules/pkg/.git", "invalid");
    expect(await nestedRepoCandidates(new GitRunner(), root)).toEqual([nested, tracked].sort());
  });

  it("resolves ordinary clones and linked checkouts in a non-Git workspace", async () => {
    const folder = track(tmpDir());
    const first = childRepo(folder, "alpha");
    const other = childRepo(folder, "projects/team/two words");
    const outside = track(makeRepo());
    const linked = path.join(folder, "worktrees", "side");
    git(outside, "worktree", "add", "-q", "-b", "side", linked);
    write(linked, "README.md", "modified");
    write(other, "untracked.md");
    write(folder, "invalid/.git", "not git metadata");
    const searches: string[] = [];
    const store = new RepoStore(new GitRunner(), folder, true, () => [], (root) =>
      workspaceGitMarkers(root, ["alpha", "invalid", "projects", "node_modules", "worktrees"], async (name) => {
        searches.push(name);
        if (name === "projects") return [path.join(other, ".git/HEAD")];
        if (name === "worktrees") return [path.join(linked, ".git")];
        return [];
      }));
    expect((await store.refresh())?.root).toBe(first);
    expect(store.repositories.map((r) => r.root)).toEqual([first, other, outside]);
    expect(store.repoForWorktree(linked)?.root).toBe(outside);
    expect(store.findWorktree(linked)?.status?.dirtyCount).toBe(1);
    expect(store.findWorktree(other)?.status?.dirtyCount).toBe(1);
    expect(store.watchTargets()).toContain(path.join(other, ".git", "index"));
    store.selectRepository(other);
    fs.unlinkSync(path.join(other, "untracked.md"));
    await store.refresh({ reuseDiscovery: true });
    expect(store.snapshot?.root).toBe(other);
    expect(store.findWorktree(other)?.status?.dirtyCount).toBe(0);
    expect(searches.sort()).toEqual(["projects", "worktrees"]);
    expect(fs.existsSync(path.join(folder, ".git"))).toBe(false);
  });

  it("searches only plain workspace folders, deduplicates explicit roots and picks up new clones on refresh", async () => {
    const first = track(makeRepo());
    const folder = track(tmpDir());
    const searches: string[] = [];
    const markers: string[] = [];
    const store = new RepoStore(new GitRunner(), first, true, () => [folder, first], async (root) => {
      searches.push(root);
      return markers;
    });
    await store.refresh();
    expect(store.repositories.map((r) => r.root)).toEqual([first]);
    const second = childRepo(folder, "new");
    const dependency = childRepo(folder, "node_modules/dep");
    const outside = track(makeRepo());
    markers.push(...[second, dependency, outside].map((root) => path.join(root, ".git/HEAD")));
    await store.refresh();
    expect(store.repositories.map((r) => r.root)).toEqual([first, second]);
    expect(searches).toEqual([folder, folder]);
  });

  it("returns null outside a repo", async () => {
    const d = track(tmpDir());
    const store = new RepoStore(new GitRunner(), d);
    expect(await store.refresh()).toBeNull();
  });

  it("exposes metadata watch targets outside the working trees", async () => {
    const root = track(makeRepo());
    git(root, "worktree", "add", "-q", "-b", "f", path.join(root, ".worktree", "f"));
    const store = new RepoStore(new GitRunner(), root);
    await store.refresh();
    const t = store.watchTargets();
    expect(t).toContain(path.join(root, ".git", "worktrees"));
    expect(t).toContain(path.join(root, ".git", "worktrees", "f", "HEAD"));
  });
});
