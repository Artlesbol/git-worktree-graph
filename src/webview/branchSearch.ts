import type { GraphBranch } from "../protocol/messages";

const split = /[\/\s._-]+/;

/** How far apart matching letters are when the query is a shorthand. */
function subsequenceGap(query: string, text: string): number {
  let first = -1;
  let index = -1;
  for (const letter of query) {
    index = text.indexOf(letter, index + 1);
    if (index < 0) return Infinity;
    if (first < 0) first = index;
  }
  return index - first + 1 - query.length;
}

/** Allow one missing, added, swapped or mistyped character in a longer word. */
function oneEditAway(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  let i = 0;
  while (i < shorter.length && shorter[i] === longer[i]) i++;
  if (shorter.length !== longer.length) return shorter.slice(i) === longer.slice(i + 1);
  return shorter.slice(i + 1) === longer.slice(i + 1) || (
    shorter[i] === longer[i + 1] && shorter[i + 1] === longer[i] &&
    shorter.slice(i + 2) === longer.slice(i + 2)
  );
}

function wordScore(word: string, name: string, parts: string[]): number {
  if (parts.includes(word)) return 0;
  if (parts.some((part) => part.startsWith(word))) return 2;
  if (name.includes(word)) return 5;
  if (word.length >= 4 && parts.some((part) => oneEditAway(word, part))) return 12;
  const gap = subsequenceGap(word, name);
  return word.length > 1 && gap <= word.length * 3 ? 18 + gap : Infinity;
}

export function findBranches(branches: readonly GraphBranch[], query: string, limit = 12): GraphBranch[] {
  const input = query.trim().toLowerCase();
  const words = input.split(split).filter(Boolean);
  return branches
    .map((branch) => {
      const name = branch.name.toLowerCase();
      const parts = name.split(split);
      const score = !input || name === input ? 0
        : name.startsWith(input) ? 1
        : name.includes(input) ? 2
        : words.length ? 3 + words.reduce((sum, word) => sum + wordScore(word, name, parts), 0)
        : Infinity;
      return { branch, score };
    })
    .filter(({ score }) => Number.isFinite(score))
    .sort((a, b) => a.score - b.score ||
      Number(b.branch.kind === "local") - Number(a.branch.kind === "local") ||
      Number(Boolean(b.branch.worktreePath)) - Number(Boolean(a.branch.worktreePath)) ||
      a.branch.name.localeCompare(b.branch.name))
    .slice(0, limit)
    .map(({ branch }) => branch);
}
