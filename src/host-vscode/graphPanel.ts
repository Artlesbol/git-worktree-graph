import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { GitRunner, RepoStore, loadCommitFiles, loadGraph } from "../core";
import {
  HostMessage,
  PROTOCOL_VERSION,
  WorktreeSummary,
  parseWebviewMessage,
} from "../protocol/messages";
import { openCommitFile } from "./diff";

export class GraphPanel {
  private static current: GraphPanel | undefined;
  private limit: number;
  private disposables: vscode.Disposable[] = [];

  static show(
    context: vscode.ExtensionContext,
    store: RepoStore,
    runner: GitRunner,
    focusHash?: string,
  ): void {
    if (GraphPanel.current) {
      GraphPanel.current.panel.reveal();
      void GraphPanel.current.push(focusHash);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      "gitWorktreeGraph.graph",
      "Worktree Graph",
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "media")],
      },
    );
    GraphPanel.current = new GraphPanel(panel, context, store, runner);
    void GraphPanel.current.push(focusHash);
  }

  static refresh(): void {
    void GraphPanel.current?.push();
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    context: vscode.ExtensionContext,
    private readonly store: RepoStore,
    private readonly runner: GitRunner,
  ) {
    this.limit = vscode.workspace
      .getConfiguration("gitWorktreeGraph")
      .get<number>("graphPageSize", 1000);
    panel.webview.html = this.html(context);
    panel.onDidDispose(() => this.dispose(), null, this.disposables);
    panel.webview.onDidReceiveMessage(
      (raw) => void this.onMessage(raw),
      null,
      this.disposables,
    );
  }

  private dispose(): void {
    GraphPanel.current = undefined;
    this.disposables.forEach((d) => d.dispose());
  }

  private post(message: HostMessage): void {
    void this.panel.webview.postMessage(message);
  }

  private async onMessage(raw: unknown): Promise<void> {
    const msg = parseWebviewMessage(raw);
    const repo = this.store.snapshot;
    if (!msg) {
      return;
    }
    try {
      switch (msg.type) {
        case "ready":
          await this.push();
          break;
        case "refresh":
          await this.store.refresh();
          break;
        case "selectRepository":
          this.store.selectRepository(msg.path);
          break;
        case "loadMore":
          this.limit += vscode.workspace
            .getConfiguration("gitWorktreeGraph")
            .get<number>("graphPageSize", 1000);
          await this.push();
          break;
        case "commitFiles":
          if (repo) {
            const files = await loadCommitFiles(this.runner, repo.root, msg.hash);
            this.post({ v: PROTOCOL_VERSION, type: "commitFiles", hash: msg.hash, files });
          }
          break;
        case "openCommitFile":
          if (repo) {
            await openCommitFile(repo.root, msg.hash, msg.file);
          }
          break;
        case "revealWorktree":
          await vscode.commands.executeCommand("gitWorktreeGraph.revealWorktree", msg.path);
          break;
        case "openWorktreeWindow":
          if (repo?.worktrees.some((w) => w.path === msg.path)) {
            await vscode.commands.executeCommand("gitWorktreeGraph.openWorktreeWindow", msg.path);
          }
          break;
      }
    } catch (e) {
      this.post({ v: PROTOCOL_VERSION, type: "error", message: String(e) });
    }
  }

  async push(focusHash?: string): Promise<void> {
    const repo = this.store.snapshot;
    if (!repo) {
      this.post({ v: PROTOCOL_VERSION, type: "error", message: "No git repository found." });
      return;
    }
    try {
      const page = await loadGraph(this.runner, repo.root, repo.worktrees, this.limit);
      if (this.store.snapshot?.root !== repo.root) return;
      const worktrees: WorktreeSummary[] = repo.worktrees.map((w) => ({
        path: w.path,
        name: w.path.split("/").pop() ?? w.path,
        branch: w.branch,
        head: w.head,
        dirty: w.status?.dirtyCount ?? 0,
        ahead: w.status?.ahead ?? 0,
        behind: w.status?.behind ?? 0,
        isMain: w.isMain,
        locked: w.locked,
        prunable: w.prunable,
        hasAgents: w.agents.length > 0,
      }));
      const branchWorktrees: Record<string, string> = {};
      for (const b of repo.branches) {
        if (b.worktreePath) {
          branchWorktrees[b.name] = b.worktreePath;
        }
      }
      this.post({
        v: PROTOCOL_VERSION,
        type: "state",
        repositories: this.store.repositories.map((r) => ({ root: r.root, name: r.root.split(/[\\/]/).pop() ?? r.root })),
        repositoryRoot: repo.root,
        worktrees,
        branchWorktrees,
        rows: page.rows,
        laneCount: page.laneCount,
        hasMore: page.hasMore,
        focusHash,
      });
    } catch (e) {
      this.post({ v: PROTOCOL_VERSION, type: "error", message: String(e) });
    }
  }

  private html(context: vscode.ExtensionContext): string {
    const webview = this.panel.webview;
    const uri = (file: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, "media", "webview", file));
    const nonce = crypto.randomBytes(16).toString("base64");
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${uri("index.css")}">
</head><body><div id="app"></div>
<script nonce="${nonce}" src="${uri("index.js")}"></script>
</body></html>`;
  }
}
