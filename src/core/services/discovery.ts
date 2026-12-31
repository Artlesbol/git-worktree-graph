import * as fs from "node:fs/promises";
import * as path from "node:path";
import { GitRunner } from "../git/runner";
import {
  parseCheckIgnore,
  parseNulList,
  parseRefs,
  parseStatusV2,
  parseWorktreeList,
  refsToBranches,
  REF_FORMAT,
  RawWorktree,
} from "../git/parsers";
import { AgentsDiff, AgentsDoc, Branch, Worktree, WorktreeStatus } from "../model/types";

export const AGENTS_FILE = "AGENTS.md";

export async function realpathSafe(p: string): Promise<string> {
  try {
    return await fs.realpath(p);
  } catch {
    return path.resolve(p);
  }
}

export interface ResolvedRepo {
  commonDir: string;
  root: string;
  worktrees: RawWorktree[];
}

const dependencyDirs = ["node_modules", ".venv"];
const maxGroupSize = 256;
const groupDepth = 3;

/** Only probe .git at paths reported by Git. Never recursively list a worktree. */
export async function nestedRepoCandidates(runner: GitRunner, root: string): Promise<string[]> {
  const args = [
    "ls-files", "-z", "--others", "--directory", "-x", "*", "-x", "!*/",
    ...dependencyDirs.flatMap((name) => ["-x", name + "/"]),
  ];
  const entries = parseNulList(await runner.text(root, [...args, "--stage"]));
  const found = new Set<string>();
  const tracked = new Set<string>();
  let groups: string[] = [];
  for (const entry of entries) {
    if (entry.endsWith("/")) {
      groups.push(entry.slice(0, -1));
      continue;
    }
    const file = entry.slice(entry.indexOf("\t") + 1);
    if (entry.startsWith("160000 ")) {
      found.add(path.resolve(root, file));
      continue;
    }
    // A folder that acquired its own Git history can still have files in
    // the parent index. Git won't list that folder among untracked entries.
    const parts = file.split("/");
    for (let i = 1; i < parts.length && i <= groupDepth; i++) {
      if (dependencyDirs.includes(parts[i - 1])) break;
      tracked.add(parts.slice(0, i).join("/"));
    }
  }

  const hasMarker = async (dir: string) => {
    const full = path.resolve(root, dir);
    try {
      await fs.access(path.join(full, ".git"));
      found.add(full);
      return true;
    } catch { return false; }
  };
  await Promise.all([...tracked].map(hasMarker));

  // Ask Git for one more level at a time. Stop at repository boundaries
  // and don't descend into large collections of generated output.
  for (let level = 1; groups.length && level <= groupDepth; level++) {
    const markers = await Promise.all(groups.map(hasMarker));
    if (level === groupDepth) break;
    const parents = groups.filter((_, i) => !markers[i]);
    groups = [];
    for (let i = 0; i < parents.length; i += 64) {
      const batch = parents.slice(i, i + 64);
      const patterns = batch.map((dir) => ":(glob)" + dir.replace(/[\\*?\[]/g, "\\$&") + "/*/");
      const output = await runner.text(root, [...args, "--", ...patterns]).catch(() => "");
      const children = new Map<string, string[]>();
      for (const entry of parseNulList(output)) {
        if (!entry.endsWith("/")) continue;
        const dir = entry.slice(0, -1);
        const parent = path.posix.dirname(dir);
        const siblings = children.get(parent) ?? [];
        siblings.push(dir);
        children.set(parent, siblings);
      }
      for (const dirs of children.values()) {
        if (dirs.length <= maxGroupSize) groups.push(...dirs);
      }
    }
  }
  return [...found].sort();
}

/** Only ask the editor to search inside plain groups, never inside known clones. */
export async function workspaceGitMarkers(
  folder: string,
  childNames: string[],
  searchGroup: (name: string) => Promise<string[]>,
): Promise<string[]> {
  const markers: string[] = [];
  const children = childNames.filter((name) => name !== ".git" && !dependencyDirs.includes(name));
  for (let i = 0; i < children.length; i += 4) {
    await Promise.all(children.slice(i, i + 4).map(async (name) => {
      const marker = path.join(folder, name, ".git");
      try {
        await fs.access(marker);
        markers.push(marker);
      } catch {
        markers.push(...await searchGroup(name).catch(() => []));
      }
    }));
  }
  return markers;
}

/** Translate workspace search hits into candidate paths. Git still verifies each one. */
export function workspaceRepoCandidates(folder: string, markers: readonly string[]): string[] {
  const candidates = new Set<string>();
  for (const marker of markers) {
    const git = path.basename(marker) === "HEAD" ? path.dirname(marker) : marker;
    if (path.basename(git) !== ".git") continue;
    const root = path.dirname(git);
    const relative = path.relative(folder, root);
    if (!relative || path.isAbsolute(relative)) continue;
    // Skip Git's own metadata, dependencies, and hits outside this folder.
    const parts = relative.split(path.sep);
    if (parts.some((part) => part === ".." || part === ".git" || dependencyDirs.includes(part))) continue;
    candidates.add(root);
  }
  return [...candidates].sort();
}

/**
 * Resolve any path inside a repo or one of its worktrees (wherever they live,
 * including gitignored `.worktree/` dirs) to the main repository.
 */
export async function resolveRepo(runner: GitRunner, anyPath: string): Promise<ResolvedRepo | null> {
  const res = await runner.run(
    anyPath,
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { allowFailure: true },
  );
  if (res.code !== 0) {
    return null;
  }
  const commonDir = await realpathSafe(res.stdout.toString("utf8").trim());
  const list = await listWorktrees(runner, anyPath, commonDir);
  const root = list[0] ? await realpathSafe(list[0].path) : path.dirname(commonDir);
  return { commonDir, root, worktrees: list };
}

async function listWorktrees(runner: GitRunner, cwd: string, commonDir: string): Promise<RawWorktree[]> {
  const out = await runner.text(cwd, ["worktree", "list", "--porcelain", "-z"]);
  const worktrees = parseWorktreeList(out);
  // Git reports the metadata directory as the main worktree for absorbed
  // submodules. core.worktree, relative to that directory, is the actual root.
  if (worktrees[0] && !worktrees[0].bare && await realpathSafe(worktrees[0].path) === commonDir) {
    const config = await runner.run(cwd, ["config", "--path", "--get", "core.worktree"], { allowFailure: true });
    if (config.code === 0) {
      const value = config.stdout.toString("utf8").trim();
      if (value) worktrees[0].path = path.resolve(worktrees[0].path, value);
    }
  }
  return worktrees;
}

export async function readMergeHead(runner: GitRunner, worktreePath: string): Promise<string | undefined> {
  const result = await runner.run(worktreePath, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"], { allowFailure: true });
  return result.code === 0 ? result.stdout.toString("utf8").trim() : undefined;
}

export async function readStatus(runner: GitRunner, worktreePath: string): Promise<WorktreeStatus> {
  const [out, mergeHead] = await Promise.all([
    runner.text(worktreePath, ["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all"]),
    readMergeHead(runner, worktreePath),
  ]);
  const parsed = parseStatusV2(out);
  return {
    changes: parsed.changes,
    dirtyCount: new Set(parsed.changes.map((c) => c.path)).size,
    mergeHead,
    upstream: parsed.upstream,
    ahead: parsed.ahead,
    behind: parsed.behind,
  };
}

export async function readBranches(
  runner: GitRunner,
  cwd: string,
  worktrees: RawWorktree[],
): Promise<Branch[]> {
  const out = await runner.text(cwd, [
    "for-each-ref",
    `--format=${REF_FORMAT}`,
    "refs/heads",
    "refs/remotes",
  ]);
  const byBranch = new Map<string, string>();
  for (const wt of worktrees) {
    if (wt.branch) {
      byBranch.set(wt.branch, wt.path);
    }
  }
  return refsToBranches(parseRefs(out), byBranch);
}

const posix = (p: string) => p.split(path.sep).join("/");

/** Discover AGENTS.md files in a worktree using git, plus targeted stats for ignored ones. */
export async function discoverAgents(
  runner: GitRunner,
  worktreePath: string,
  mainPath: string | null,
): Promise<AgentsDoc[]> {
  const spec = [`:(glob)${AGENTS_FILE}`, `:(glob)**/${AGENTS_FILE}`];
  const [trackedOut, untrackedOut, allFilesOut] = await Promise.all([
    runner.text(worktreePath, ["ls-files", "-z", "--", ...spec]),
    runner.text(worktreePath, ["ls-files", "-z", "--others", "--exclude-standard", "--", ...spec]),
    runner.text(worktreePath, ["ls-files", "-z"]),
  ]);
  const tracked = new Set(parseNulList(trackedOut));
  const untracked = new Set(parseNulList(untrackedOut));

  // Candidate dirs for ignored AGENTS.md: root + tracked dirs up to depth 3. Never walk the disk.
  const dirs = new Set<string>([""]);
  for (const file of parseNulList(allFilesOut)) {
    const parts = file.split("/").slice(0, -1);
    for (let d = 1; d <= Math.min(parts.length, 3); d += 1) {
      dirs.add(parts.slice(0, d).join("/"));
    }
  }
  const ignoredCandidates: string[] = [];
  await Promise.all(
    [...dirs].map(async (dir) => {
      const rel = dir ? `${dir}/${AGENTS_FILE}` : AGENTS_FILE;
      if (tracked.has(rel) || untracked.has(rel)) {
        return;
      }
      try {
        await fs.access(path.join(worktreePath, rel));
        ignoredCandidates.push(rel);
      } catch {
        /* not present */
      }
    }),
  );

  let ignoreRules = new Map<string, string>();
  if (ignoredCandidates.length > 0) {
    const res = await runner.run(
      worktreePath,
      ["check-ignore", "-v", "-z", "--stdin", "--no-index"],
      { input: ignoredCandidates.join("\0") + "\0", allowFailure: true },
    );
    ignoreRules = parseCheckIgnore(res.stdout.toString("utf8"));
  }

  const entries: Array<{ rel: string; state: AgentsDoc["state"]; rule?: string }> = [
    ...[...tracked].map((rel) => ({ rel, state: "tracked" as const })),
    ...[...untracked].map((rel) => ({ rel, state: "untracked" as const })),
    ...ignoredCandidates
      .filter((rel) => ignoreRules.has(rel))
      .map((rel) => ({ rel, state: "ignored" as const, rule: ignoreRules.get(rel) })),
  ];
  entries.sort((a, b) => a.rel.localeCompare(b.rel));

  const docs: AgentsDoc[] = [];
  for (const e of entries) {
    const absPath = path.join(worktreePath, e.rel);
    const scope = path.posix.dirname(e.rel);
    docs.push({
      relPath: e.rel,
      absPath,
      worktreePath,
      scopeDir: scope === "." ? "" : scope,
      state: e.state,
      ignoreRule: e.rule,
      diffVsMain: mainPath && mainPath !== worktreePath ? await compareWithMain(absPath, mainPath, e.rel) : undefined,
    });
  }
  return docs;
}

async function compareWithMain(absPath: string, mainPath: string, rel: string): Promise<AgentsDiff> {
  try {
    const [a, b] = await Promise.all([
      fs.readFile(absPath),
      fs.readFile(path.join(mainPath, rel)),
    ]);
    return a.equals(b) ? "same" : "modified";
  } catch {
    return "missing";
  }
}

export async function buildWorktree(
  runner: GitRunner,
  raw: RawWorktree,
  index: number,
  mainPath: string | null,
): Promise<Worktree> {
  const wt: Worktree = {
    ...raw,
    path: await realpathSafe(raw.path),
    isMain: index === 0,
    status: null,
    agents: [],
  };
  if (raw.bare || raw.prunable) {
    return wt;
  }
  const [status, agents] = await Promise.all([
    readStatus(runner, wt.path).catch(() => null),
    discoverAgents(runner, wt.path, mainPath).catch(() => []),
  ]);
  wt.status = status;
  wt.agents = agents;
  return wt;
}

export { posix as toPosix };
