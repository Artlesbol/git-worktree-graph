import { realpath, stat } from "node:fs/promises";
import * as path from "node:path";
import type { FileChange } from "../model/types";
import type { GitRunner } from "../git/runner";
import { readDiffPreview } from "./preview";

export type ResolvedChange =
  | { kind: "commit"; root: string; hash: string; file: { path: string; origPath?: string; status: string } }
  | { kind: "worktree"; root: string; change: FileChange };

export function containsPath(root: string, file: string) {
  const rel = path.relative(root, file);
  return !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep);
}

/** Only called for changes resolved from a displayed commit or known worktree. */
export async function openDocument(runner: GitRunner, target: ResolvedChange, checkout: string | undefined, diff: boolean) {
  const file = target.kind === "commit" ? target.file : target.change;
  const label = target.kind === "commit" ? target.hash.slice(0, 10) : target.change.area;
  const name = file.path;
  if (diff) {
    const input = target.kind === "commit" ? { ...target.file, hash: target.hash } : target.change;
    const patch = await readDiffPreview(runner, target.root, input, undefined, true);
    return { kind: "diff" as const, name, label, text: patch.lines.join("\n"), truncated: patch.truncated };
  }
  if (checkout) {
    const absolute = path.resolve(checkout, name);
    if (!containsPath(checkout, absolute)) throw new Error("Invalid checkout path.");
    try {
      const actual = await realpath(absolute);
      if (!containsPath(await realpath(checkout), actual)) throw new Error("File points outside the checkout.");
      if (!(await stat(actual)).isFile()) throw new Error("The selected path is not a regular file.");
      return { kind: "file" as const, path: actual };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  // The working copy is absent. For a deletion show the last version that existed.
  const old = file.origPath ?? name;
  const spec = target.kind === "commit"
    ? target.file.status.startsWith("D") ? target.hash + "^1:" + old : target.hash + ":" + name
    : target.change.area === "unstaged" || (target.change.area === "staged" && target.change.code !== "D")
      ? ":" + name : "HEAD:" + old;
  const blob = await runner.run(target.root, ["cat-file", "blob", spec], { maxStdoutBytes: 1024 * 1024 });
  if (blob.stdout.includes(0)) throw new Error("Binary revision cannot be displayed as text.");
  return { kind: "revision" as const, name, label: spec, text: blob.stdout.toString("utf8"), truncated: !!blob.outputTruncated };
}
