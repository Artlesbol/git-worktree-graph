import { describe, expect, it } from "vitest";
import { GitRunner, RepoStore } from "../src/core";
import { GraphSession } from "../src/protocol/graphSession";
import { HostMessage, PROTOCOL_VERSION as v } from "../src/protocol/messages";
import { cleanup, git, makeRepo, write } from "./helpers";

describe("read-only graph session", () => {
  it("only serves displayed commits and changes from discovered checkouts", async () => {
    const root = makeRepo();
    const runner = new GitRunner();
    const store = new RepoStore(runner, root);
    const messages: HostMessage[] = [];
    const graph = new GraphSession(store, runner, message => messages.push(message));
    try {
      write(root, "README.md", "local edit\n");
      const repo = await store.refresh();
      const hash = git(root, "rev-parse", "HEAD").trim();
      await graph.onMessage({ v, type: "ready" });
      expect(messages.pop()).toMatchObject({ type: "state", repositoryRoot: root, worktrees: [{ dirty: 1 }] });
      await graph.onMessage({ v, type: "commitFiles", hash });
      expect(messages.pop()).toMatchObject({ type: "commitFiles", files: [{ path: "README.md" }] });
      await graph.onMessage({ v, type: "commitFiles", hash: "a".repeat(40) });
      await graph.onMessage({ v, type: "selectRepository", path: "/" });
      await graph.onMessage({ v, type: "mergeBranch" });
      expect(messages).toHaveLength(0);
      expect(store.snapshot).toBe(repo);
      const target = { kind: "worktree", area: "unstaged", worktreePath: root, path: "README.md" };
      await graph.onMessage({ v, type: "fileDiff", request: 1, target });
      expect(messages.pop()).toMatchObject({ type: "fileDiff", preview: { lines: expect.arrayContaining(["+local edit"]) } });
      await graph.onMessage({ v, type: "fileDiff", request: 2, target: { ...target, worktreePath: "/" } });
      expect(messages.pop()).toMatchObject({ type: "fileDiff", error: expect.any(String) });
      expect(git(root, "status", "--porcelain")).toBe(" M README.md\n");
    } finally {
      graph.dispose();
      cleanup(root);
    }
  });

  it("cancels Git reads after a workspace is disconnected", async () => {
    const controller = new AbortController();
    const runner = new GitRunner({ signal: controller.signal });
    controller.abort();
    await expect(runner.text(process.cwd(), ["--version"])).rejects.toMatchObject({ name: "AbortError" });
  });
});
