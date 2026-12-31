import { describe, expect, it } from "vitest";
import { columnLayout, columns, resetColumns, resizeColumns } from "../src/webview/columnLayout";

describe("graph columns", () => {
  it("moves each separator while keeping the other boundaries and total width fixed", () => {
    const grid = columnLayout(1000, 4, {});
    for (const [index, key] of columns.slice(0, -1).entries()) {
      const next = columnLayout(1000, 4, resizeColumns(grid, key, 17));
      const expected = { ...grid.sizes };
      expected[key] += 17;
      expected[columns[index + 1]] -= 17;
      expect(next.sizes).toEqual(expected);
      expect(next.tableWidth).toBe(1000);
      const { graph, message, author, date, commit } = next.sizes;
      expect(message + author + date + commit).toBe(1000 - graph - 10);
      expect(resetColumns(next, key)).toEqual({});
    }
  });

  it("keeps the graph readable and allows horizontal scrolling when even minimums do not fit", () => {
    const grid = columnLayout(960, 12, {});
    const small = columnLayout(960, 12, resizeColumns(grid, "graph", -900));
    expect(small.step).toBe(8);
    expect(small.sizes.graph).toBe(grid.minimum.graph);
    const large = columnLayout(960, 12, resizeColumns(grid, "graph", 900));
    expect(large.sizes.message).toBe(grid.minimum.message);
    const tiny = columnLayout(200, 12, {});
    expect(tiny.tableWidth).toBeGreaterThan(200);
    expect(tiny.sizes.message).toBe(tiny.minimum.message);
    expect(tiny.sizes.commit).toBe(tiny.minimum.commit);
  });

  it("skips hidden columns and keeps their saved widths when resizing or resetting", () => {
    const saved = { author: 160, date: 89 };
    const narrow = columnLayout(500, 2, saved);
    expect(narrow.visible).toEqual(["graph", "message", "date", "commit"]);
    expect(resizeColumns(narrow, "message", -30)).toEqual({ author: 160, date: 119 });
    const tiny = columnLayout(375, 2, saved);
    expect(tiny.visible).toEqual(["graph", "message", "commit"]);
    const resized = columnLayout(375, 2, resizeColumns(tiny, "message", 6));
    expect(resized.sizes.commit).toBe(70);
    expect(resetColumns(resized, "message")).toEqual(saved);
  });

  it("temporarily compresses large saved widths in a smaller viewport", () => {
    const prefs = { author: 380, date: 290, commit: 200, graph: 450 };
    const grid = columnLayout(700, 8, prefs);
    expect(grid.tableWidth).toBe(700);
    for (const key of columns) expect(grid.sizes[key]).toBeGreaterThanOrEqual(grid.minimum[key]);
    expect(columnLayout(1700, 8, grid.prefs).sizes).toMatchObject(prefs);
    expect(resetColumns(grid, "author")).toEqual({ commit: 200, graph: 450 });
    const narrow = columnLayout(600, 8, { graph: 580 });
    const adjusted = columnLayout(600, 8, resizeColumns(narrow, "author", 10));
    expect(adjusted.sizes.graph).toBe(narrow.sizes.graph);
    expect(adjusted.sizes.author).toBe(narrow.sizes.author + 10);
  });
});
