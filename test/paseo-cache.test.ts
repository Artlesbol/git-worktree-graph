import { expect, it, vi } from "vitest";
import { IdlePool } from "../paseo/server/pool";
import { GitRunner, RepoStore } from "../src/core";
import { GraphSession } from "../src/protocol/graphSession";
import { ByteLru } from "../src/protocol/memoryCache";
import { HostMessage, PROTOCOL_VERSION as v } from "../src/protocol/messages";
import { cleanup, git, makeRepo } from "./helpers";

it("leases one cached session at a time and releases expired and displaced sessions", () => {
  vi.useFakeTimers();
  try {
    const pool = new IdlePool<{ close(): void }>(1, 500);
    const first = { close: vi.fn() };
    const second = { close: vi.fn() };
    pool.retain("one", first);
    expect(pool.take("one")).toBe(first);
    expect(pool.take("one")).toBeUndefined();
    pool.retain("one", first);
    pool.retain("two", second);
    expect(first.close).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(501);
    expect(second.close).toHaveBeenCalledOnce();
    expect(pool.take("two")).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

it("reuses graph pages across tab mounts and repository switches, then invalidates only the changed clone", async () => {
  const a = makeRepo(), b = makeRepo();
  const runner = new GitRunner();
  const run = vi.spyOn(runner, "run");
  const store = new RepoStore(runner, a, false, () => [b]);
  const messages: HostMessage[] = [];
  const session = new GraphSession(store, runner, m => messages.push(m),
    undefined, undefined, {}, new ByteLru(1024 * 1024, 6));
  const ready = () => session.onMessage({ v, type: "ready" });
  try {
    await store.refresh();
    await ready();
    store.selectRepository(b);
    await ready();
    run.mockClear();
    store.selectRepository(a);
    await ready();
    await ready();
    expect(run).not.toHaveBeenCalled();
    git(a, "commit", "--allow-empty", "-qm", "fresh");
    await store.refreshRepository(a);
    await ready();
    expect(run.mock.calls.every(([cwd]) => cwd === a)).toBe(true);
    expect(messages.at(-1)).toMatchObject({ rows: [{ commit: { subject: "fresh" } }, expect.anything()] });
    run.mockClear();
    store.selectRepository(b);
    await ready();
    expect(run).not.toHaveBeenCalled();
  } finally {
    session.dispose();
    cleanup(a, b);
  }
});
