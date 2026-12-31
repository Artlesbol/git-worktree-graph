import * as vscode from "vscode";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import { FileChange, GitOps } from "../core";

export const BASELINE_SCHEME = "gwg-git";

/** Read-only provider for git blobs (HEAD:path, :path (index), <hash>:path). */
export class BaselineContentProvider implements vscode.TextDocumentContentProvider {
  constructor(private readonly ops: GitOps) {}

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const params = new URLSearchParams(uri.query);
    const worktree = params.get("worktree");
    const spec = params.get("spec");
    if (!worktree || !spec) {
      return "";
    }
    return (await this.ops.readBlob(worktree, spec)).toString("utf8");
  }
}

export function blobUri(worktree: string, relPath: string, spec: string): vscode.Uri {
  return vscode.Uri.from({
    scheme: BASELINE_SCHEME,
    path: `/${relPath}`,
    query: new URLSearchParams({ worktree, spec }).toString(),
  });
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Open a change. For unstaged changes the right side is the real on-disk file in the worktree,
 * so it is directly editable. Staged changes compare HEAD against the index (read-only).
 */
export async function openChange(worktree: string, change: FileChange): Promise<void> {
  const abs = path.join(worktree, change.path);
  const name = `${change.path} (${path.basename(worktree)})`;

  if (change.area === "untracked" || change.area === "conflict") {
    await vscode.window.showTextDocument(vscode.Uri.file(abs), { preview: false });
    return;
  }
  const orig = change.origPath ?? change.path;
  if (change.area === "staged") {
    const left = blobUri(worktree, orig, `HEAD:${orig}`);
    const right = blobUri(worktree, change.path, `:${change.path}`);
    await vscode.commands.executeCommand("vscode.diff", left, right, `${name} (staged)`);
    return;
  }
  const left = blobUri(worktree, change.path, `:${change.path}`);
  if (change.code === "D" || !(await exists(abs))) {
    await vscode.commands.executeCommand("vscode.open", left);
    return;
  }
  await vscode.commands.executeCommand("vscode.diff", left, vscode.Uri.file(abs), `${name} (working tree)`);
}

export async function openWorktreeFile(worktree: string, change: FileChange): Promise<void> {
  const file = path.join(worktree, change.path);
  if (await exists(file)) {
    await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(file));
    return;
  }
  const original = change.origPath ?? change.path;
  const baseline = change.area === "unstaged" ? `:${change.path}` : `HEAD:${original}`;
  await vscode.commands.executeCommand("vscode.open", blobUri(worktree, original, baseline));
}

export async function openCommitRevision(
  root: string, hash: string, file: { status: string; path: string; origPath?: string },
): Promise<void> {
  const deleted = file.status.startsWith("D");
  const filename = deleted ? file.origPath ?? file.path : file.path;
  const revision = deleted ? `${hash}^1` : hash;
  await vscode.commands.executeCommand("vscode.open", blobUri(root, filename, `${revision}:${filename}`));
}

export async function openCommitFile(
  worktree: string,
  hash: string,
  file: { status: string; path: string; origPath?: string },
): Promise<void> {
  const left = blobUri(worktree, file.origPath ?? file.path, `${hash}^:${file.origPath ?? file.path}`);
  const right = blobUri(worktree, file.path, `${hash}:${file.path}`);
  await vscode.commands.executeCommand(
    "vscode.diff",
    left,
    right,
    `${file.path} (${hash.slice(0, 7)})`,
  );
}
