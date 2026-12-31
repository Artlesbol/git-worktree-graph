import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Worktree } from "../src/core";
import { commitCheckout, openCommitFile, openCommitWorkingFile, openWorktreeFile } from "../src/host-vscode/diff";
import { cleanup, tmpDir, write } from "./helpers";

const host = vi.hoisted(() => ({
  execute: vi.fn(), workspace: vi.fn(), notice: vi.fn(), status: vi.fn(),
}));
vi.mock("vscode", () => ({
  Uri: { file: (fsPath: string) => ({ scheme: "file", fsPath }), from: (parts: object) => parts },
  ViewColumn: { Active: -1 },
  commands: { executeCommand: host.execute },
  workspace: { getWorkspaceFolder: host.workspace },
  window: { showInformationMessage: host.notice, setStatusBarMessage: host.status },
}));

describe("Open file", () => {
  let root: string;
  const options = { viewColumn: -1, preview: false };
  const disk = (file: string) => ({ scheme: "file", fsPath: path.join(root, file) });
  const tree = (name: string, head: string) => ({ path: path.join(root, name), head } as Worktree);
  beforeEach(() => {
    vi.clearAllMocks();
    root = tmpDir();
    host.workspace.mockReturnValue({ name: "workspace" });
  });
  afterEach(() => cleanup(root));

  it("opens and reveals the selected checkout even when two checkouts share a tip and path", async () => {
    const main = tree("main", "a"), linked = tree("linked", "a");
    const file = { status: "M", path: "src/a b.ts" };
    for (const wt of [main, linked]) write(wt.path, file.path, wt.path);
    const checkout = commitCheckout([main, linked], "a", new Map(), linked.path);
    await openCommitWorkingFile(main.path, "a", file, checkout);
    const uri = disk("linked/src/a b.ts");
    expect(host.execute.mock.calls).toEqual([["vscode.open", uri, options], ["revealInExplorer", uri]]);
  });

  it("follows the closest visible ancestry and never trusts an arbitrary path hint", () => {
    const main = tree("main", "m"), linked = tree("linked", "l");
    const parents = new Map([["m", ["b"]], ["b", ["a"]], ["l", ["a"]]]);
    expect(commitCheckout([main, linked], "a", parents, "/outside")).toBe(linked.path);
    expect(commitCheckout([main, linked], "l", parents, main.path)).toBe(linked.path);
    host.workspace.mockImplementation((uri) => uri.fsPath === linked.path);
    expect(commitCheckout([main, linked], "other", parents)).toBe(linked.path);
    expect(commitCheckout([{ ...main, bare: true }, { ...linked, prunable: true }], "l", parents)).toBeUndefined();
  });

  it("reveals a working change at its new path and leaves gitlink directories in Explorer", async () => {
    write(root, "src/new.ts");
    await openWorktreeFile(root, { code: "R", area: "staged", path: "src/new.ts", origPath: "old.ts" });
    await openWorktreeFile(root, { code: "M", area: "unstaged", path: "src" });
    expect(host.execute.mock.calls).toEqual([
      ["vscode.open", disk("src/new.ts"), options], ["revealInExplorer", disk("src/new.ts")],
      ["revealInExplorer", disk("src")],
    ]);
  });

  it("falls back to the parent revision and closest existing directory for deletions", async () => {
    write(root, "src/keep.ts");
    const file = { status: "D", path: "src/gone/file.ts" };
    await openCommitWorkingFile(root, "abc", file, root);
    const [, uri] = host.execute.mock.calls[0];
    expect(uri.scheme).toBe("gwg-git");
    expect(new URLSearchParams(uri.query).get("spec")).toBe("abc^1:src/gone/file.ts");
    expect(host.execute.mock.calls[1]).toEqual(["revealInExplorer", disk("src")]);
    expect(host.status).toHaveBeenCalledOnce();
  });

  it("opens an external worktree in the current editor without changing workspace folders", async () => {
    host.workspace.mockReturnValue(undefined);
    write(root, "test.ts");
    await openWorktreeFile(root, { code: "?", area: "untracked", path: "test.ts" });
    expect(host.execute.mock.calls).toEqual([["vscode.open", disk("test.ts"), options]]);
    expect(host.notice).toHaveBeenCalledWith(expect.stringContaining(path.join(root, "test.ts")));
  });

  it("keeps historical comparisons separate and rejects paths escaping the worktree", async () => {
    await expect(openCommitWorkingFile(root, "abc", { status: "M", path: "../file" }, root)).rejects.toThrow();
    await openCommitFile(root, "abc", { status: "M", path: "file" });
    const blob = expect.objectContaining({ scheme: "gwg-git" });
    expect(host.execute.mock.calls).toEqual([["vscode.diff", blob, blob, "file (abc)"]]);
  });
});
