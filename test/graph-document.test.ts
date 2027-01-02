import { expect, it } from "vitest";
import { symlinkSync } from "node:fs";
import { GitRunner, RepoStore } from "../src/core";
import { GraphSession } from "../src/protocol/graphSession";
import { PROTOCOL_VERSION as v } from "../src/protocol/messages";
import { cleanup, git, makeRepo, write } from "./helpers";

it("opens the selected file, full patch and deleted revision with path validation", async () => {
  const root = makeRepo();
  const runner = new GitRunner();
  const store = new RepoStore(runner, root);
  const graph = new GraphSession(store, runner, () => {});
  try {
    git(root, "rm", "-q", "README.md");
    git(root, "commit", "-qm", "remove");
    const hash = git(root, "rev-parse", "HEAD").trim();
    const long = Array.from({ length: 320 }, (_, i) => "line " + i).join("\n") + "\n";
    write(root, "draft.txt", long);
    symlinkSync("/etc/hosts", root + "/external");
    await store.refresh();
    await graph.onMessage({ v, type: "ready" });
    const target = { kind: "worktree", worktreePath: root, area: "untracked", path: "draft.txt" } as const;
    expect(await graph.document(target, root, false)).toEqual({ kind: "file", path: root + "/draft.txt" });
    expect(await graph.document(target, root, true)).toMatchObject({
      kind: "diff", truncated: false, text: expect.stringContaining("+line 319"),
    });
    await expect(graph.document({ ...target, path: "../other" }, root, false)).rejects.toThrow();
    await expect(graph.document({ ...target, path: "external" }, root, false)).rejects.toThrow(/outside/);
    const deleted = { kind: "commit", hash, path: "README.md" } as const;
    expect(await graph.document(deleted, root, false)).toMatchObject({ kind: "revision", text: "hello\n" });
    expect(await graph.document(deleted, root, true)).toMatchObject({ kind: "diff", text: expect.stringContaining("-hello") });
  } finally {
    graph.dispose();
    cleanup(root);
  }
});
