import type { Worktree } from "../model/types";

/** Prefer an explicit checkout, otherwise follow the nearest HEAD in the loaded graph. */
export function chooseCheckout(
  worktrees: Worktree[], hash: string, parents: ReadonlyMap<string, string[]>, preferred: string | undefined, inWorkspace: (path: string) => boolean,
): string | undefined {
  const live = worktrees.filter((wt) => !wt.bare && !wt.prunable);
  const selected = live.find((wt) => wt.path === preferred && wt.head === hash);
  if (selected) return selected.path;

  // Git lists the main checkout first. Prefer workspace folders when distances tie.
  const queue: { id: string; root: string }[] = [];
  const external: typeof queue = [];
  for (const wt of live) {
    const group = inWorkspace(wt.path) ? queue : external;
    group.push({ id: wt.head, root: wt.path });
  }
  queue.push(...external);
  const seen = new Set<string>();
  for (const { id, root } of queue) {
    if (id === hash) return root;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const parent of parents.get(id) ?? []) queue.push({ id: parent, root });
  }
  return queue[0]?.root;
}
