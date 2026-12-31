import { Branch, Commit, CommitRef, FileChange } from "../model/types";

export interface RawWorktree {
  path: string;
  head: string;
  branch: string | null;
  detached: boolean;
  locked: boolean;
  lockReason?: string;
  prunable: boolean;
  prunableReason?: string;
  bare: boolean;
}

/** Parse `git worktree list --porcelain -z`. */
export function parseWorktreeList(output: string): RawWorktree[] {
  const result: RawWorktree[] = [];
  let cur: RawWorktree | null = null;
  const flush = () => {
    if (cur) {
      result.push(cur);
      cur = null;
    }
  };
  for (const field of output.split("\0")) {
    if (field === "") {
      flush();
      continue;
    }
    if (field.startsWith("worktree ")) {
      flush();
      cur = {
        path: field.slice(9),
        head: "",
        branch: null,
        detached: false,
        locked: false,
        prunable: false,
        bare: false,
      };
      continue;
    }
    if (!cur) {
      continue;
    }
    if (field.startsWith("HEAD ")) {
      cur.head = field.slice(5);
    } else if (field.startsWith("branch ")) {
      cur.branch = field.slice(7).replace(/^refs\/heads\//, "");
    } else if (field === "detached") {
      cur.detached = true;
    } else if (field === "bare") {
      cur.bare = true;
    } else if (field === "locked" || field.startsWith("locked ")) {
      cur.locked = true;
      cur.lockReason = field.length > 7 ? field.slice(7) : undefined;
    } else if (field === "prunable" || field.startsWith("prunable ")) {
      cur.prunable = true;
      cur.prunableReason = field.length > 9 ? field.slice(9) : undefined;
    }
  }
  flush();
  return result;
}

export interface ParsedStatus {
  changes: FileChange[];
  branchHead: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
}

/** Parse `git status --porcelain=v2 -z --branch --untracked-files=all`. */
export function parseStatusV2(output: string): ParsedStatus {
  const parsed: ParsedStatus = { changes: [], branchHead: null, upstream: null, ahead: 0, behind: 0 };
  const tokens = output.split("\0");
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t === "") {
      continue;
    }
    if (t.startsWith("# ")) {
      const [key, ...rest] = t.slice(2).split(" ");
      const value = rest.join(" ");
      if (key === "branch.head") {
        parsed.branchHead = value === "(detached)" ? null : value;
      } else if (key === "branch.upstream") {
        parsed.upstream = value;
      } else if (key === "branch.ab") {
        const m = /^\+(\d+) -(\d+)$/.exec(value);
        if (m) {
          parsed.ahead = Number(m[1]);
          parsed.behind = Number(m[2]);
        }
      }
      continue;
    }
    const kind = t[0];
    if (kind === "?") {
      parsed.changes.push({ path: t.slice(2), area: "untracked", code: "?" });
    } else if (kind === "1") {
      const f = splitFields(t, 8);
      pushXY(parsed.changes, f[1], f[8]);
    } else if (kind === "2") {
      const f = splitFields(t, 9);
      const orig = tokens[(i += 1)];
      pushXY(parsed.changes, f[1], f[9], orig);
    } else if (kind === "u") {
      const f = splitFields(t, 10);
      parsed.changes.push({ path: f[10], area: "conflict", code: "U" });
    }
  }
  return parsed;
}

/** Split off the first `n` space-separated fields; the remainder (a path) is kept whole. */
function splitFields(line: string, n: number): string[] {
  const out: string[] = [];
  let start = 0;
  for (let k = 0; k < n; k += 1) {
    const idx = line.indexOf(" ", start);
    out.push(line.slice(start, idx));
    start = idx + 1;
  }
  out.push(line.slice(start));
  return out;
}

function pushXY(list: FileChange[], xy: string, path: string, origPath?: string): void {
  const [x, y] = [xy[0], xy[1]];
  if (x !== ".") {
    list.push({ path, origPath, area: "staged", code: x });
  }
  if (y !== ".") {
    list.push({ path, origPath, area: "unstaged", code: y });
  }
}

export const REF_FORMAT = "%(refname)%1f%(objectname)%1f%(*objectname)%1f%(upstream:short)";

export interface RawRef {
  refname: string;
  tip: string;
  peeled: string;
  upstream: string | null;
}

export function parseRefs(output: string): RawRef[] {
  const refs: RawRef[] = [];
  for (const line of output.split("\n")) {
    if (!line) {
      continue;
    }
    const [refname, tip, peeled, upstream] = line.split("\x1f");
    refs.push({ refname, tip, peeled: peeled ?? "", upstream: upstream || null });
  }
  return refs;
}

export function refsToBranches(refs: RawRef[], worktreeByBranch: Map<string, string>): Branch[] {
  const branches: Branch[] = [];
  for (const r of refs) {
    if (r.refname.startsWith("refs/heads/")) {
      const name = r.refname.slice(11);
      branches.push({
        name,
        kind: "local",
        tip: r.tip,
        upstream: r.upstream,
        worktreePath: worktreeByBranch.get(name) ?? null,
      });
    } else if (r.refname.startsWith("refs/remotes/") && !r.refname.endsWith("/HEAD")) {
      branches.push({
        name: r.refname.slice(13),
        kind: "remote",
        tip: r.tip,
        upstream: null,
        worktreePath: null,
      });
    }
  }
  return branches;
}

/** Map commit hash -> decorations (branches, remotes, tags). */
export function refsToDecorations(refs: RawRef[]): Map<string, CommitRef[]> {
  const map = new Map<string, CommitRef[]>();
  const add = (hash: string, ref: CommitRef) => {
    const list = map.get(hash) ?? [];
    list.push(ref);
    map.set(hash, list);
  };
  for (const r of refs) {
    if (r.refname.startsWith("refs/heads/")) {
      add(r.tip, { name: r.refname.slice(11), kind: "branch" });
    } else if (r.refname.startsWith("refs/remotes/") && !r.refname.endsWith("/HEAD")) {
      add(r.tip, { name: r.refname.slice(13), kind: "remote" });
    } else if (r.refname.startsWith("refs/tags/")) {
      add(r.peeled || r.tip, { name: r.refname.slice(10), kind: "tag" });
    }
  }
  return map;
}

export const LOG_FORMAT = "--format=%H%x1f%P%x1f%an%x1f%aI%x1f%s";

/** Parse `git log -z --format=LOG_FORMAT`. */
export function parseLog(output: string, decorations: Map<string, CommitRef[]>): Commit[] {
  const commits: Commit[] = [];
  for (const rec of output.split("\0")) {
    const record = rec.replace(/^\n+/, "");
    if (!record) {
      continue;
    }
    const [hash, parents, author, date, subject] = record.split("\x1f");
    commits.push({
      hash,
      parents: parents ? parents.split(" ") : [],
      author,
      date,
      subject: subject ?? "",
      refs: decorations.get(hash) ?? [],
    });
  }
  return commits;
}

/** Parse NUL-separated path lists (ls-files -z etc.). */
export function parseNulList(output: string): string[] {
  return output.split("\0").filter((s) => s.length > 0);
}

/** Parse `git check-ignore -v -z` => path -> rule. */
export function parseCheckIgnore(output: string): Map<string, string> {
  const map = new Map<string, string>();
  const t = output.split("\0");
  for (let i = 0; i + 3 < t.length; i += 4) {
    const [source, linenum, pattern, path] = [t[i], t[i + 1], t[i + 2], t[i + 3]];
    if (pattern !== "") {
      map.set(path, `${source}:${linenum}:${pattern}`);
    }
  }
  return map;
}

export interface NameStatus {
  status: string;
  path: string;
  origPath?: string;
}

/** Parse `git show/diff-tree --name-status -z` output (after an empty --format). */
export function parseNameStatusZ(output: string): NameStatus[] {
  const t = output.split("\0").filter((s, i, a) => !(s === "" && i === a.length - 1));
  const out: NameStatus[] = [];
  for (let i = 0; i < t.length; i += 1) {
    const status = t[i].replace(/^\n+/, "");
    if (!status) {
      continue;
    }
    if (status[0] === "R" || status[0] === "C") {
      out.push({ status: status[0], origPath: t[i + 1], path: t[i + 2] });
      i += 2;
    } else {
      out.push({ status: status[0], path: t[i + 1] });
      i += 1;
    }
  }
  return out;
}
