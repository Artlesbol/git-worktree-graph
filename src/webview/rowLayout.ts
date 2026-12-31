/** Keep the virtual row positions and the scroll range in sync when a card is open. */
export function rowLayout(rowHeight: number, expandedIndex: number, detailHeight: number) {
  const insertAt = (expandedIndex + 1) * rowHeight;
  const extra = expandedIndex < 0 ? 0 : detailHeight;
  return {
    top(index: number): number {
      return index * rowHeight + (index > expandedIndex ? extra : 0);
    },
    indexAt(offset: number): number {
      const skipped = Math.min(extra, Math.max(0, offset - insertAt));
      return Math.floor((offset - skipped) / rowHeight);
    },
    insertAt,
  };
}
