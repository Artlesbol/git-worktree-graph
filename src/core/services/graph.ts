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
import { Commit, GraphEdge, GraphPage, GraphRow, Worktree } from "../model/types";

const COLORS = 8;

/** Pure lane assignment. Input must be in topological (children-first) order. */
export function layoutGraph(commits: Commit[], worktrees: Worktree[] = []): GraphPage {
  const lanes: Array<{ hash: string; color: number } | null> = [];
  let nextColor = 0;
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
    let lane: number;
    let color: number;
    if (incoming.length > 0) {
      lane = incoming[0];
      color = lanes[lane]!.color;
    } else {
      lane = freeSlot();
      color = nextColor++ % COLORS;
    }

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
        edges.push({ from: lane, to: existing, kind: "out", color: lanes[existing]!.color });
        return;
      }
      let target: number;
      let pColor: number;
      if (idx === 0) {
        target = lane;
        pColor = color;
      } else {
        target = freeSlot();
        pColor = nextColor++ % COLORS;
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
): Promise<GraphPage> {
  const refsOut = await runner.text(cwd, [
    "for-each-ref",
    `--format=${REF_FORMAT}`,
    "refs/heads",
    "refs/remotes",
    "refs/tags",
  ]);
  const refs = parseRefs(refsOut);
  const decorations = refsToDecorations(refs);
  const detached = new Set<string>();
  for (const wt of worktrees) {
    if (wt.detached && !wt.prunable && wt.head) {
      detached.add(wt.head);
    }
  }
  if (!startAt && refs.length === 0 && detached.size === 0) {
    return { rows: [], laneCount: 0, hasMore: false };
  }
  const out = await runner.text(cwd, [
    "log",
    "-z",
    "--topo-order",
    LOG_FORMAT,
    `-n`,
    String(limit + 1),
    ...(startAt ? [startAt] : ["--branches", "--remotes", "--tags", ...detached]),
    "--",
  ]);
  const commits = parseLog(out, decorations);
  const hasMore = commits.length > limit;
  const page = layoutGraph(commits.slice(0, limit), worktrees);
  return { ...page, hasMore };
}

export async function loadCommitFiles(
  runner: GitRunner,
  cwd: string,
  hash: string,
): Promise<NameStatus[]> {
  const out = await runner.text(cwd, [
    "show",
    "--format=",
    "--name-status",
    "-z",
    "-M",
    "--first-parent",
    hash,
  ]);
  return parseNameStatusZ(out);
}
