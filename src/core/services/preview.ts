import { GitError, GitRunner } from "../git/runner";
import type { DiffPreview, FileChange } from "../model/types";

const MAX_BYTES = 48 * 1024;
const MAX_LINES = 240;
const PATCH_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-color"];

type PreviewTarget = { hash: string; path: string; origPath?: string } | FileChange;

export async function readDiffPreview(
  runner: GitRunner, root: string, target: PreviewTarget, signal?: AbortSignal, full = false,
): Promise<DiffPreview> {
  const paths = target.origPath && target.origPath !== target.path
    ? [target.path, target.origPath] : [target.path];
  const flags = [...PATCH_FLAGS, full ? "--unified=3" : "--unified=0"];
  const untracked = "area" in target && target.area === "untracked";
  const args = ["--literal-pathspecs"];
  if ("hash" in target) {
    args.push("show", "--format=", "--first-parent", "--patch", ...flags, target.hash, "--", ...paths);
  } else if (untracked) {
    args.push("diff", "--no-index", ...flags, "--", "/dev/null", target.path);
  } else {
    args.push("diff", ...flags);
    if (target.area === "staged") args.push("--cached");
    if (target.area === "conflict") args.push("--cc");
    args.push("--", ...paths);
  }
  const result = await runner.run(root, args, { allowFailure: true, maxStdoutBytes: full ? 1024 * 1024 : MAX_BYTES, signal });
  if (!result.outputTruncated && result.code !== 0 && !(untracked && result.code === 1)) {
    throw new GitError("Could not load the inline diff", args, root, result.stderr, result.code);
  }

  const output = result.stdout.toString("utf8");
  const lines = output ? output.replace(/\n$/, "").split(/\r?\n/) : [];
  return {
    lines: full ? lines : lines.slice(0, MAX_LINES),
    truncated: Boolean(result.outputTruncated) || (!full && lines.length > MAX_LINES),
    binary: lines.some((line) => line.startsWith("Binary files ") || line === "GIT binary patch"),
  };
}
