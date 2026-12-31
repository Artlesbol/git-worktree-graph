import * as path from "node:path";
import * as vscode from "vscode";
import { fileExists, readGitBlob } from "./git/repo";
import { FileChange } from "./git/types";

export const BASELINE_SCHEME = "git-worktree-graph";

export class BaselineContentProvider implements vscode.TextDocumentContentProvider {
  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const params = new URLSearchParams(uri.query);
    const worktreePath = params.get("worktree");
    const spec = params.get("spec");
    if (!worktreePath || !spec) {
      return "";
    }
    try {
      return await readGitBlob(worktreePath, spec);
    } catch {
      return "";
    }
  }
}

export async function openChangeDiff(worktreePath: string, change: FileChange): Promise<void> {
  const absolutePath = path.join(worktreePath, change.path);
  const title = `${change.path} (${path.basename(worktreePath)})`;

  if (change.kind === "untracked") {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(absolutePath));
    await vscode.window.showTextDocument(doc, { preview: false });
    return;
  }

  const leftSpec =
    change.kind === "staged"
      ? `HEAD:${change.origPath ?? change.path}`
      : `:${change.path}`;
  const leftUri = baselineUri(worktreePath, change.origPath ?? change.path, leftSpec);

  if (change.status[0] === "D" || change.status[1] === "D") {
    const doc = await vscode.workspace.openTextDocument(leftUri);
    await vscode.window.showTextDocument(doc, { preview: true });
    return;
  }

  const rightUri = (await fileExists(absolutePath))
    ? vscode.Uri.file(absolutePath)
    : leftUri;

  await vscode.commands.executeCommand("vscode.diff", leftUri, rightUri, title);
}

function baselineUri(worktreePath: string, relativePath: string, spec: string): vscode.Uri {
  const query = new URLSearchParams({ worktree: worktreePath, spec }).toString();
  return vscode.Uri.from({
    scheme: BASELINE_SCHEME,
    path: `/${relativePath}`,
    query,
  });
}
