interface PatchCell {
  number: number;
  text: string;
  change?: "added" | "removed";
}

export type SplitPatchRow =
  | { kind: "meta"; text: string; hunk?: boolean }
  | { kind: "pair"; before?: PatchCell; after?: PatchCell };

/** Pair adjacent deletions and additions while keeping each side's source line numbers. */
export function splitPatch(lines: readonly string[]): SplitPatchRow[] {
  const rows: SplitPatchRow[] = [];
  let before = 0;
  let after = 0;
  let inHunk = false;
  let removed: PatchCell[] = [];
  let added: PatchCell[] = [];
  let notes: string[] = [];

  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      rows.push({ kind: "pair", before: removed[i], after: added[i] });
    }
    for (const text of notes) rows.push({ kind: "meta", text });
    removed = [];
    added = [];
    notes = [];
  };

  for (const line of lines) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      flush();
      inHunk = true;
      before = Number(hunk[1]);
      after = Number(hunk[2]);
      rows.push({ kind: "meta", text: line, hunk: true });
    } else if (!inHunk || line.startsWith("diff ")) {
      flush();
      inHunk = false;
      rows.push({ kind: "meta", text: line });
    } else if (line.startsWith("-")) {
      removed.push({ number: before++, text: line.slice(1), change: "removed" });
    } else if (line.startsWith("+")) {
      added.push({ number: after++, text: line.slice(1), change: "added" });
    } else if (line.startsWith("\\")) {
      notes.push(line);
    } else {
      flush();
      const text = line.startsWith(" ") ? line.slice(1) : line;
      rows.push({ kind: "pair", before: { number: before++, text }, after: { number: after++, text } });
    }
  }
  flush();
  return rows;
}

/** Read code lines only, with the prefix width supplied by the current hunk. */
export function changedPatchLines(lines: readonly string[]) {
  const changes: { text: string; kind: "added" | "removed" }[] = [];
  let prefixWidth = 0;
  let added = 0;
  let removed = 0;
  let combined = false;
  for (const line of lines) {
    const hunk = /^(@{2,}) -/.exec(line);
    if (hunk) {
      prefixWidth = hunk[1].length - 1;
      combined ||= prefixWidth > 1;
    } else if (line.startsWith("diff ")) {
      prefixWidth = 0;
    } else if (prefixWidth > 0) {
      const prefix = line.slice(0, prefixWidth);
      if (!/^[ +-]+$/.test(prefix)) continue;
      const insertion = prefix.includes("+");
      const deletion = prefix.includes("-");
      if (insertion) added++;
      if (deletion) removed++;
      if (insertion || deletion) changes.push({ text: line, kind: insertion ? "added" : "removed" });
    }
  }
  return { changes, added, removed, combined };
}
