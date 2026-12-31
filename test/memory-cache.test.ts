import { describe, expect, it } from "vitest";
import { ByteLru, cacheBudgets } from "../src/protocol/memoryCache";

describe("cache budget", () => {
  it("allocates the published 3 MiB default across file lists, previews and pages", () => {
    expect(cacheBudgets(3)).toEqual({ fileLists: 2 * 1024 * 1024, previews: 512 * 1024, pages: 512 * 1024 });
  });

  it("evicts the least recently used UTF-8 entry and does not retain oversized values", () => {
    const cache = new ByteLru<string>(10, 4);
    cache.set("a", "甲");
    cache.set("b", "乙");
    expect(cache.get("a")).toBe("甲");
    cache.set("c", "丙");
    expect(cache.peek("b")).toBeUndefined();
    expect(cache.peek("a")).toBe("甲");
    cache.set("too-large", "超出预算");
    expect(cache.peek("too-large")).toBeUndefined();
    cache.resize(5);
    expect(cache.peek("a")).toBeUndefined();
    expect(cache.peek("c")).toBe("丙");
  });
});
