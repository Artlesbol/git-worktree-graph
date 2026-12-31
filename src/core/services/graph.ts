import { GitRunner } from "../git/runner";
import {
  LOG_FORMAT,
  NameStatus,
  parseLog,
  parseNameStatusZ,
  parseRefs,
  refsToDecorations,
  REF_FORMAT,
} from "../git/parsers";
import { Commit, CommitPeople, GraphEdge, GraphPage, GraphRow, Worktree } from "../model/types";

const COLORS = 8;

/** Pure lane assignment. Input must be in topological (children-first) order. */
export function layoutGraph(
  commits: Commit[],
  worktrees: Worktree[] = [],
  trunkHead: string | undefined = commits[0]?.hash,
): GraphPage {
  const lanes: Array<{ hash: string; color: number } | null> = [];
  const trunk = new Set<string>();
  const commitsByHash = new Map(commits.map((commit) => [commit.hash, commit]));
  for (let hash: string | undefined = trunkHead; hash && !trunk.has(hash); hash = commitsByHash.get(hash)?.parents[0]) {
    trunk.add(hash);
  }
  // Keep blue for the trunk even when a newer branch is traversed first.
  let nextColor = 0;
  const branchColor = () => 1 + (nextColor++ % (COLORS - 1));
  let maxLanes = 0;
  const headsByHash = new Map<string, string[]>();
  for (const wt of worktrees) {
    if (wt.head) {
      const list = headsByHash.get(wt.head) ?? [];
      list.push(wt.path);
      headsByHash.set(wt.head, list);
    }
  }
  const freeSlot = () => {
    const i = lanes.indexOf(null);
    return i === -1 ? lanes.length : i;
  };

  const rows: GraphRow[] = [];
  for (const commit of commits) {
    const edges: GraphEdge[] = [];
    const incoming: number[] = [];
    lanes.forEach((l, i) => {
      if (l && l.hash === commit.hash) {
        incoming.push(i);
      }
    });
    const isTrunk = trunk.has(commit.hash);
    const trunkLane = isTrunk ? incoming.find((i) => lanes[i]?.color === 0) : undefined;
    const lane = trunkLane ?? incoming[0] ?? freeSlot();
    const color = isTrunk ? 0 : lanes[lane]?.color ?? branchColor();

    // Lines coming into this node from above, and vertical pass-throughs.
    lanes.forEach((l, i) => {
      if (!l) {
        return;
      }
      if (l.hash === commit.hash) {
        edges.push({ from: i, to: lane, kind: "in", color: l.color });
      } else {
        edges.push({ from: i, to: i, kind: "pass", color: l.color });
      }
    });

    for (const i of incoming) {
      lanes[i] = null;
    }
    lanes[lane] = null;

    // Outgoing edges to parents.
    commit.parents.forEach((parent, idx) => {
      const existing = lanes.findIndex((l) => l?.hash === parent);
      if (existing !== -1) {
        edges.push({ from: lane, to: existing, kind: "out", color: idx === 0 ? color : lanes[existing]!.color });
        return;
      }
      let target: number;
      let pColor: number;
      if (idx === 0) {
        target = lane;
        pColor = color;
      } else {
        target = freeSlot();
        pColor = branchColor();
      }
      lanes[target] = { hash: parent, color: pColor };
      edges.push({ from: lane, to: target, kind: "out", color: pColor });
    });

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop();
    }
    maxLanes = Math.max(maxLanes, lane + 1, lanes.length);
    rows.push({ commit, lane, color, edges, worktreeHeads: headsByHash.get(commit.hash) ?? [] });
  }
  return { rows, laneCount: maxLanes, hasMore: false };
}

export async function loadGraph(
  runner: GitRunner,
  cwd: string,
  worktrees: Worktree[],
  limit: number,
  startAt?: string,
  options: { branchTips?: string[]; showRemote?: boolean } = {},
): Promise<GraphPage> {
  if (!startAt && options.branchTips?.length === 0) return { rows: [], laneCount: 0, hasMore: false };
  const refsOut = await runner.text(cwd, [
    "for-each-ref",
    `--format=${REF_FORMAT}`,
    "refs/heads",
    "refs/remotes",
    "refs/tags",
  ]);
  const refs = parseRefs(refsOut);
  const shownRefs = options.showRemote === false ? refs.filter((ref) => !ref.refname.startsWith("refs/remotes/")) : refs;
  const decorations = refsToDecorations(shownRefs);
  const detached = new Set<string>();
  for (const wt of worktrees) {
    if (wt.detached && !wt.prunable && wt.head) {
      detached.add(wt.head);
    }
  }
  if (!startAt && !options.branchTips && shownRefs.length === 0 && detached.size === 0) {
    return { rows: [], laneCount: 0, hasMore: false };
  }
  const out = await runner.text(cwd, [
    "log",
    "-z",
    "--topo-order",
    LOG_FORMAT,
    `-n`,
    String(limit + 1),
    ...(startAt ? [startAt] : options.branchTips ??
      ["--branches", ...(options.showRemote === false ? [] : ["--remotes"]), "--tags", ...detached]),
    "--",
  ]);
  const commits = parseLog(out, decorations);
  const hasMore = commits.length > limit;
  const trunkHead = ["refs/remotes/origin/HEAD", "refs/heads/main", "refs/heads/master"]
    .map((name) => refs.find((ref) => ref.refname === name)?.tip)
    .find(Boolean) ?? worktrees.find((wt) => wt.isMain)?.head;
  const page = layoutGraph(commits.slice(0, limit), worktrees, trunkHead);
  return { ...page, hasMore };
}

export interface CommitDetails {
  message: string;
  people: CommitPeople;
  files: NameStatus[];
}

export async function loadCommitDetails(runner: GitRunner, cwd: string, hash: string): Promise<CommitDetails> {
  const out = await runner.text(cwd, [
    "show",
    "--format=format:%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%B%x00",
    "--raw",
    "--numstat",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "-z",
    "-M",
    "--first-parent",
    hash,
    "--",
  ]);
  // Split only the fixed header, leaving the NUL-delimited file list intact.
  const fields = out.split("\0", 7);
  if (fields.length < 7) throw new Error("Incomplete commit details");
  const [an, ae, ad, cn, ce, cd, message] = fields;
  const filesStart = fields.reduce((offset, field) => offset + field.length + 1, 0);
  return {
    message: message.trimEnd(),
    people: {
      author: { name: an, email: ae, date: ad },
      committer: { name: cn, email: ce, date: cd },
    },
    files: parseNameStatusZ(out.slice(filesStart)),
  };
}

export async function loadCommitFiles(runner: GitRunner, cwd: string, hash: string): Promise<NameStatus[]> {
  return (await loadCommitDetails(runner, cwd, hash)).files;
}
