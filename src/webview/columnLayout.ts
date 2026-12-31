import { ColumnWidths, MAX_COLUMN_WIDTH } from "../protocol/messages";

export const columns = ["graph", "message", "author", "date", "commit"] as const;
export type Column = typeof columns[number];
const fixed = ["graph", "author", "date", "commit"] as const;
const endPadding = 10;
const laneWidth = 14;

export function columnLayout(width: number, lanes: number, prefs: ColumnWidths) {
  const minimum = { graph: Math.max(36, lanes * 8 + 10), message: 112, author: 48, date: 46, commit: 48 };
  const defaults = {
    graph: Math.max(52, lanes * laneWidth + 10),
    author: Math.max(74, Math.min(120, Math.round(width * 0.11))),
    date: 92,
    commit: 76,
  };
  const sizes = { ...minimum };
  const compressed = new Set<keyof ColumnWidths>();
  let available = Math.floor(width) - endPadding - minimum.message;
  let spare = 0;
  for (const key of fixed) {
    if ((key === "author" && width <= 560) || (key === "date" && width <= 420)) {
      sizes[key] = 0;
      continue;
    }
    sizes[key] = Math.max(minimum[key], prefs[key] ?? defaults[key]);
    available -= sizes[key];
    spare += sizes[key] - minimum[key];
  }
  // Fit saved desktop widths in narrower panes without overwriting the preferences.
  if (available < 0 && spare > 0) {
    const fraction = Math.min(1, -available / spare);
    for (const key of fixed) {
      if (!sizes[key]) continue;
      const shrink = Math.ceil((sizes[key] - minimum[key]) * fraction);
      if (shrink > 0) compressed.add(key);
      sizes[key] -= shrink;
      available += shrink;
    }
  }
  sizes.message += Math.max(0, available);
  return {
    sizes, minimum, prefs, compressed,
    visible: columns.filter((key) => sizes[key] > 0),
    tracks: columns.map((key) => `${sizes[key]}px`).join(" "),
    tableWidth: columns.reduce((sum, key) => sum + sizes[key], endPadding),
    step: Math.min(laneWidth, (sizes.graph - 10) / Math.max(1, lanes)),
  };
}

export type ColumnLayout = ReturnType<typeof columnLayout>;

export function resizeColumns(grid: ColumnLayout, left: Column, offset: number): ColumnWidths {
  const { visible, sizes, minimum, prefs } = grid;
  const index = visible.indexOf(left);
  const right = visible[index + 1];
  if (index < 0 || !right) return prefs;
  const room = (key: Column) => key === "message" ? Infinity : Math.max(0, MAX_COLUMN_WIDTH - sizes[key]);
  const towardLeft = Math.min(sizes[left] - minimum[left], room(right));
  const towardRight = Math.min(sizes[right] - minimum[right], room(left));
  const delta = Math.max(-towardLeft, Math.min(Math.round(offset), towardRight));
  if (!delta) return prefs;
  const next = { ...prefs };
  // Anchor other fixed columns when the pane has temporarily shrunk the saved sizes.
  for (const key of grid.compressed) next[key] = sizes[key];
  if (left !== "message") next[left] = sizes[left] + delta;
  if (right !== "message") next[right] = sizes[right] - delta;
  return next;
}

export function resetColumns(grid: ColumnLayout, left: Column): ColumnWidths {
  const next = { ...grid.prefs };
  const index = grid.visible.indexOf(left);
  if (index >= 0) {
    for (const key of grid.visible.slice(index, index + 2)) {
      if (key !== "message") delete next[key];
    }
  }
  return next;
}
