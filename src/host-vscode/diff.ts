import * as vscode from "vscode";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import { FileChange, GitOps, Worktree } from "../core";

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

/** Prefer an explicit checkout, otherwise follow the nearest HEAD in the loaded graph. */
export function commitCheckout(
  worktrees: Worktree[], hash: string, parents: ReadonlyMap<string, string[]>, preferred?: string,
): string | undefined {
  const live = worktrees.filter((wt) => !wt.bare && !wt.prunable);
  const selected = live.find((wt) => wt.path === preferred && wt.head === hash);
  if (selected) return selected.path;

  // Git lists the main checkout first. Prefer workspace folders when distances tie.
  const queue: { id: string; root: string }[] = [];
  const external: typeof queue = [];
  for (const wt of live) {
    const group = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(wt.path)) ? queue : external;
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

async function statIfPresent(file: string) {
  try {
    return await fs.stat(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    return undefined;
  }
}

async function openWorkingFile(root: string | undefined, relative: string, fallback: vscode.Uri): Promise<void> {
  const options = { viewColumn: vscode.ViewColumn.Active, preview: false };
  if (!root) {
    await vscode.commands.executeCommand("vscode.open", fallback, options);
    vscode.window.setStatusBarMessage("No checkout available. Opened the read-only Git revision.", 6000);
    return;
  }
  const file = path.resolve(root, relative);
  const rel = path.relative(root, file);
  if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error("Invalid worktree file path.");
  }
  const stat = await statIfPresent(file);
  const uri = vscode.Uri.file(file);
  // A gitlink is a directory. Only select it, never open a new folder window.
  if (!stat?.isDirectory()) {
    await vscode.commands.executeCommand("vscode.open", stat ? uri : fallback, options);
  }
  if (!vscode.workspace.getWorkspaceFolder(uri)) {
    void vscode.window.showInformationMessage(`${stat ? "" : "Opened a read-only Git revision. "}Outside this workspace: ${file}`);
    return;
  }
  if (stat) {
    await vscode.commands.executeCommand("revealInExplorer", uri);
    return;
  }
  // Deleted files have no Explorer item. Select their closest surviving folder.
  let folder = path.dirname(file);
  while (vscode.workspace.getWorkspaceFolder(vscode.Uri.file(folder))) {
    if ((await statIfPresent(folder))?.isDirectory()) {
      await vscode.commands.executeCommand("revealInExplorer", vscode.Uri.file(folder));
      break;
    }
    if (folder === root || folder === path.dirname(folder)) break;
    folder = path.dirname(folder);
  }
  vscode.window.setStatusBarMessage(`${relative} is missing from this checkout. Opened the read-only Git revision.`, 6000);
}

export async function openWorktreeFile(worktree: string, change: FileChange): Promise<void> {
  const original = change.origPath ?? change.path;
  const baseline = change.area === "unstaged" ? `:${change.path}` : `HEAD:${original}`;
  await openWorkingFile(worktree, change.path, blobUri(worktree, original, baseline));
}

export async function openCommitWorkingFile(
  root: string, hash: string, file: { status: string; path: string; origPath?: string }, checkout: string | undefined,
): Promise<void> {
  const deleted = file.status.startsWith("D");
  const filename = deleted ? file.origPath ?? file.path : file.path;
  const revision = deleted ? `${hash}^1` : hash;
  await openWorkingFile(checkout, file.path, blobUri(root, filename, `${revision}:${filename}`));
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
