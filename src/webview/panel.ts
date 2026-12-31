import * as vscode from "vscode";
import { openChangeDiff } from "../diff";
import { loadRepoSnapshot, resolveRepoRoot } from "../git/repo";
import { FileChange, RepoSnapshot } from "../git/types";
import { renderPanelHtml } from "./html";

export class WorktreeGraphPanel {
  public static current: WorktreeGraphPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private snapshot: RepoSnapshot | null = null;

  private constructor(panel: vscode.WebviewPanel) {
    this.panel = panel;
    this.panel.onDidDispose(() => {
      WorktreeGraphPanel.current = undefined;
    });
    this.panel.webview.onDidReceiveMessage((message) => {
      void this.onMessage(message);
    });
  }

  public static async show(): Promise<void> {
    if (WorktreeGraphPanel.current) {
      WorktreeGraphPanel.current.panel.reveal(vscode.ViewColumn.One);
      await WorktreeGraphPanel.current.refresh();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      "gitWorktreeGraph",
      "Git Worktree Graph",
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true },
    );
    WorktreeGraphPanel.current = new WorktreeGraphPanel(panel);
    await WorktreeGraphPanel.current.refresh();
  }

  public static async refreshCurrent(): Promise<void> {
    if (WorktreeGraphPanel.current) {
      await WorktreeGraphPanel.current.refresh();
    }
  }

  private async refresh(): Promise<void> {
    try {
      const root = await resolveRepoRoot();
      if (!root) {
        this.snapshot = null;
        this.panel.webview.html = renderPanelHtml(
          null,
          "No Git repository found in the current workspace.",
        );
        return;
      }
      this.snapshot = await loadRepoSnapshot(root);
      this.panel.webview.html = renderPanelHtml(this.snapshot, null);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.panel.webview.html = renderPanelHtml(null, message);
    }
  }

  private async onMessage(message: {
    type: string;
    path?: string;
    worktreePath?: string;
    change?: FileChange;
  }): Promise<void> {
    if (message.type === "refresh") {
      await this.refresh();
      return;
    }
    if (message.type === "openWorktree" && message.path) {
      await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(message.path), true);
      return;
    }
    if (message.type === "openChange" && message.worktreePath && message.change) {
      await openChangeDiff(message.worktreePath, message.change);
    }
  }
}
