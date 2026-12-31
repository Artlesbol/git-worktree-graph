import { describe, expect, it } from "vitest";
import { rowLayout } from "../src/webview/rowLayout";

describe("graph row positions", () => {
  it("keeps the selected commit fixed and shifts later rows below the detail card", () => {
    const layout = rowLayout(26, 3, 120);
    expect(layout.top(3)).toBe(78);
    expect(layout.insertAt).toBe(104);
    expect(layout.top(4)).toBe(224);
    expect(layout.indexAt(103)).toBe(3);
    expect(layout.indexAt(185)).toBe(4);
    expect(layout.indexAt(250)).toBe(5);
    expect(rowLayout(26, -1, 120).top(5)).toBe(130);
  });
});
