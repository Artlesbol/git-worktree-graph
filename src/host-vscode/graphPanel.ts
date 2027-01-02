import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { GitRunner, Repo, RepoStore } from "../core";
import { GraphSession } from "../protocol/graphSession";
import { BranchPreferences, GraphFocus, PROTOCOL_VERSION, WebviewMessage, isColumnWidths, parseWebviewMessage } from "../protocol/messages";
import { DEFAULT_CACHE_BUDGET_MIB } from "../protocol/memoryCache";
import { commitCheckout, openChange, openCommitFile, openCommitWorkingFile, openWorktreeFile } from "./diff";

const PREFERENCES_KEY = "gitWorktreeGraph.branchViews";
const COLUMN_WIDTHS_KEY = "gitWorktreeGraph.columnWidths";

export class GraphPanel extends GraphSession {
  private static current: GraphPanel | undefined;
  private persist?: NodeJS.Timeout;
  private disposables: vscode.Disposable[] = [];

  static show(
    context: vscode.ExtensionContext,
    store: RepoStore,
    runner: GitRunner,
    focus?: GraphFocus,
  ): void {
    if (GraphPanel.current) {
      GraphPanel.current.panel.reveal();
      GraphPanel.current.requestFocus(focus);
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
    GraphPanel.current.requestFocus(focus);
  }

  static refresh(): void {
    GraphPanel.current?.refresh();
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly context: vscode.ExtensionContext,
    store: RepoStore,
    runner: GitRunner,
  ) {
    super(store, runner, message => void panel.webview.postMessage(message),
      () => vscode.workspace.getConfiguration("gitWorktreeGraph").get<number>("graphPageSize", 1000),
      () => vscode.workspace.getConfiguration("gitWorktreeGraph").get<number>("cacheBudgetMiB", DEFAULT_CACHE_BUDGET_MIB),
      context.workspaceState.get<Record<string, BranchPreferences>>(PREFERENCES_KEY, {}));
    panel.onDidDispose(() => this.dispose(), null, this.disposables);
    panel.webview.onDidReceiveMessage(
      (raw) => {
        if (parseWebviewMessage(raw)?.type === "ready") {
          const widths = context.workspaceState.get(COLUMN_WIDTHS_KEY);
          if (isColumnWidths(widths)) void panel.webview.postMessage({ v: PROTOCOL_VERSION, type: "columnWidths", widths });
        }
        void this.onMessage(raw);
      },
      null,
      this.disposables,
    );
    panel.webview.html = this.html(context);
  }

  override dispose(): void {
    super.dispose();
    if (this.persist) this.persistBranchViews();
    GraphPanel.current = undefined;
    this.disposables.forEach((d) => d.dispose());
  }

  protected override persistPreferences(): void {
    clearTimeout(this.persist);
    this.persist = setTimeout(() => this.persistBranchViews(), 250);
  }

  private persistBranchViews(): void {
    clearTimeout(this.persist);
    this.persist = undefined;
    void this.context.workspaceState.update(PREFERENCES_KEY, this.branchViews);
  }

  protected override reveal(path: string): void {
    void vscode.commands.executeCommand("gitWorktreeGraph.revealWorktree", path, false);
  }

  protected override async hostAction(msg: WebviewMessage, repo: Repo | null): Promise<void> {
    switch (msg.type) {
      case "setColumnWidths":
        await this.context.workspaceState.update(COLUMN_WIDTHS_KEY, msg.widths);
        break;
      case "mergeBranch":
        if (repo) await vscode.commands.executeCommand("gitWorktreeGraph.mergeBranch");
        break;
      case "mergeTo": {
        const branch = repo?.branches.find((entry) => entry.name === msg.name && entry.kind === msg.kind);
        if (branch && (!msg.targetPath || repo?.worktrees.some((wt) => wt.path === msg.targetPath))) {
          await vscode.commands.executeCommand("gitWorktreeGraph.mergeBranch", {
            branch, targetPath: msg.targetPath,
          });
        }
        break;
      }
      case "mergeIntoWorktree":
      case "finishMerge":
      case "abortMerge":
        if (repo?.worktrees.some((wt) => wt.path === msg.path)) {
          await vscode.commands.executeCommand(`gitWorktreeGraph.${msg.type}`, msg.path);
        }
        break;
      case "openWorktreeChange": {
        const wt = repo?.worktrees.find((w) => w.path === msg.path);
        const change = wt?.status?.changes.find((c) => c.path === msg.changePath && c.area === msg.area);
        if (wt && change) await openChange(wt.path, change);
        break;
      }
      case "openChangedFile":
      case "openFileDiff": {
        if (!repo) break;
        const target = await this.resolveChange(repo, msg.target);
        if (!target || this.store.snapshot?.root !== repo.root) break;
        if (target.kind === "commit") {
          if (msg.type === "openChangedFile") {
            const view = this.displayed;
            if (view?.repo.root !== repo.root || !view.parents.has(target.hash)) break;
            const checkout = commitCheckout(repo.worktrees, target.hash, view.parents, msg.target.worktreePath);
            await openCommitWorkingFile(target.root, target.hash, target.file, checkout);
          } else {
            await openCommitFile(target.root, target.hash, target.file);
          }
        } else {
          const open = msg.type === "openChangedFile" ? openWorktreeFile : openChange;
          await open(target.root, target.change);
        }
        break;
      }
      case "copyBranchName": {
        if (!repo || this.displayed?.repo.root !== repo.root) break;
        const branch = repo.branches.find((b) => b.kind === msg.kind && b.name === msg.name);
        if (branch) {
          await vscode.commands.executeCommand("gitWorktreeGraph.copyBranchName", { kind: "branch", branch });
        }
        break;
      }
      case "copyCommitId":
        if (repo && this.displayed?.repo.root === repo.root && this.displayed.parents.has(msg.hash)) {
          await vscode.env.clipboard.writeText(msg.hash);
          vscode.window.setStatusBarMessage("Commit ID copied", 2000);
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
