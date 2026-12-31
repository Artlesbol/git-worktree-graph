import { FileChange, WorktreeInfo } from "./types";

export function parseWorktreePorcelain(output: string): Omit<WorktreeInfo, "changes" | "isMain">[] {
  const records: Omit<WorktreeInfo, "changes" | "isMain">[] = [];
  let current: Partial<Omit<WorktreeInfo, "changes" | "isMain">> | null = null;

  const flush = () => {
    if (!current?.path || !current.head) {
      current = null;
      return;
    }
    records.push({
      path: current.path,
      head: current.head,
      branch: current.branch ?? null,
      detached: Boolean(current.detached),
      locked: Boolean(current.locked),
      prunable: Boolean(current.prunable),
      bare: Boolean(current.bare),
    });
    current = null;
  };

  for (const rawLine of output.split("\n")) {
    const line = rawLine.trimEnd();
    if (line.length === 0) {
      flush();
      continue;
    }
    if (line.startsWith("worktree ")) {
      flush();
      current = { path: line.slice("worktree ".length) };
      continue;
    }
    if (!current) {
      continue;
    }
    if (line.startsWith("HEAD ")) {
      current.head = line.slice("HEAD ".length);
    } else if (line.startsWith("branch ")) {
      current.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
    } else if (line === "detached") {
      current.detached = true;
    } else if (line === "bare") {
      current.bare = true;
    } else if (line.startsWith("locked")) {
      current.locked = true;
    } else if (line.startsWith("prunable")) {
      current.prunable = true;
    }
  }
  flush();
  return records;
}

export function parseStatusPorcelainZ(buffer: Buffer): FileChange[] {
  const text = buffer.toString("utf8");
  if (text.length === 0) {
    return [];
  }

  const entries = text.split("\0").filter((entry) => entry.length > 0);
  const changes: FileChange[] = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.length < 4) {
      continue;
    }
    const x = entry[0];
    const y = entry[1];
    const firstPath = entry.slice(3);
    const renamed = x === "R" || x === "C" || y === "R" || y === "C";
    let origPath: string | undefined;
    let currentPath = firstPath;
    // porcelain -z reverses rename fields: "to" comes first, then "from".
    if (renamed && i + 1 < entries.length) {
      i += 1;
      origPath = entries[i];
    }

    if (x === "?" && y === "?") {
      changes.push({ path: currentPath, kind: "untracked", status: "??" });
      continue;
    }
    if (x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D")) {
      changes.push({ path: currentPath, origPath, kind: "conflict", status: `${x}${y}` });
      continue;
    }
    if (x !== " " && x !== "?") {
      changes.push({ path: currentPath, origPath, kind: "staged", status: `${x}${y}` });
    }
    if (y !== " " && y !== "?") {
      changes.push({ path: currentPath, origPath, kind: "unstaged", status: `${x}${y}` });
    }
  }

  return changes;
}

export function parseBranchLines(output: string): { name: string; head: string; current: boolean }[] {
  return output
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .map((line) => {
      const [name, head, headMarker] = line.split("\t");
      return {
        name,
        head,
        current: headMarker === "*",
      };
    });
}

export function parseCommitLines(output: string): {
  hash: string;
  parents: string[];
  author: string;
  date: string;
  subject: string;
}[] {
  return output
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .map((line) => {
      const [hash, parents, author, date, ...subjectParts] = line.split("\t");
      return {
        hash,
        parents: parents ? parents.split(" ").filter(Boolean) : [],
        author,
        date,
        subject: subjectParts.join("\t"),
      };
    });
}
