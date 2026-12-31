import * as crypto from "node:crypto";
import * as path from "node:path";
import * as vscode from "vscode";
import { GitRunner, Repo, RepoStore, loadCommitFiles, loadGraph } from "../core";
import {
  COMMIT_FILE_PAGE_SIZE,
  CommitFile,
  GraphFocus,
  HostMessage,
  PROTOCOL_VERSION,
  WorktreeChangePage,
  WorktreeSummary,
  parseWebviewMessage,
} from "../protocol/messages";
import { openChange, openCommitFile } from "./diff";

export class GraphPanel {
  private static current: GraphPanel | undefined;
  private limit: number;
  private ready = false;
  private refreshId = 0;
  private pendingFocus?: GraphFocus;
  private history?: { repositoryRoot: string; focus: GraphFocus };
  private displayed?: { repo: Repo; hashes: Set<string>; historyHead?: string };
  private readonly commitFiles = new Map<string, Promise<CommitFile[]>>();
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
    void GraphPanel.current?.push();
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    context: vscode.ExtensionContext,
    private readonly store: RepoStore,
    private readonly runner: GitRunner,
  ) {
    this.limit = this.pageSize();
    panel.onDidDispose(() => this.dispose(), null, this.disposables);
    panel.webview.onDidReceiveMessage(
      (raw) => void this.onMessage(raw),
      null,
      this.disposables,
    );
    panel.webview.html = this.html(context);
  }

  private dispose(): void {
    this.ready = false;
    this.refreshId++;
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
          this.ready = true;
          await this.push();
          break;
        case "refresh":
          await this.store.refresh();
          break;
        case "selectRepository":
          if (msg.path !== repo?.root && this.store.repositories.some((r) => r.root === msg.path)) {
            this.pendingFocus = undefined;
            this.history = undefined;
            this.limit = this.pageSize();
            this.store.selectRepository(msg.path);
          }
          break;
        case "showAllBranches":
          this.history = undefined;
          this.pendingFocus = undefined;
          await this.push();
          break;
        case "focusWorktree": {
          const wt = repo?.worktrees.find((w) => w.path === msg.path);
          if (wt) {
            this.requestFocus({ hash: wt.head, label: wt.branch ?? path.basename(wt.path), worktreePath: wt.path });
            void vscode.commands.executeCommand("gitWorktreeGraph.revealWorktree", wt.path, false);
          }
          break;
        }
        case "focusBranch": {
          const branch = repo?.branches.find((b) => b.name === msg.name && b.kind === msg.kind);
          if (branch) {
            this.requestFocus({ hash: branch.tip, label: branch.name, worktreePath: branch.worktreePath ?? undefined });
            if (branch.worktreePath) {
              void vscode.commands.executeCommand("gitWorktreeGraph.revealWorktree", branch.worktreePath, false);
            }
          }
          break;
        }
        case "mergeBranch":
          if (repo) await vscode.commands.executeCommand("gitWorktreeGraph.mergeBranch");
          break;
        case "mergeIntoWorktree":
        case "finishMerge":
        case "abortMerge":
          if (repo?.worktrees.some((wt) => wt.path === msg.path)) {
            await vscode.commands.executeCommand(`gitWorktreeGraph.${msg.type}`, msg.path);
          }
          break;
        case "worktreeChanges": {
          if (repo) {
            this.post({ v: PROTOCOL_VERSION, type: "worktreeChanges", ...this.worktreePage(repo, msg.path) });
          }
          break;
        }
        case "openWorktreeChange": {
          const wt = repo?.worktrees.find((w) => w.path === msg.path);
          const change = wt?.status?.changes.find((c) => c.path === msg.changePath && c.area === msg.area);
          if (wt && change) await openChange(wt.path, change);
          break;
        }
        case "loadMore":
          this.limit += this.pageSize();
          await this.push();
          break;
        case "commitFiles":
          if (repo) {
            const files = await this.filesForCommit(repo, msg.hash);
            const page = Math.floor((msg.offset ?? 0) / COMMIT_FILE_PAGE_SIZE);
            const lastPage = Math.max(0, Math.ceil(files.length / COMMIT_FILE_PAGE_SIZE) - 1);
            const offset = Math.min(page, lastPage) * COMMIT_FILE_PAGE_SIZE;
            this.post({
              v: PROTOCOL_VERSION, type: "commitFiles", hash: msg.hash, repositoryRoot: repo.root,
              files: files.slice(offset, offset + COMMIT_FILE_PAGE_SIZE), offset, total: files.length,
            });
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

  private pageSize(): number {
    return vscode.workspace.getConfiguration("gitWorktreeGraph").get<number>("graphPageSize", 1000);
  }

  private worktreePage(repo: Repo, worktreePath: string): WorktreeChangePage {
    const changes = repo.worktrees.find((wt) => wt.path === worktreePath)?.status?.changes ?? [];
    return { path: worktreePath, changes: changes.slice(0, 50), total: changes.length };
  }

  private filesForCommit(repo: Repo, hash: string): Promise<CommitFile[]> {
    const key = `${repo.commonDir}:${hash}`;
    const cached = this.commitFiles.get(key);
    if (cached) {
      this.commitFiles.delete(key);
      this.commitFiles.set(key, cached);
      return cached;
    }
    const request = loadCommitFiles(this.runner, repo.root, hash).catch((error) => {
      if (this.commitFiles.get(key) === request) this.commitFiles.delete(key);
      throw error;
    });
    this.commitFiles.set(key, request);
    const oldest = this.commitFiles.keys().next().value;
    if (this.commitFiles.size > 24 && oldest !== undefined) this.commitFiles.delete(oldest);
    return request;
  }

  private requestFocus(focus?: GraphFocus): void {
    const repo = this.store.snapshot;
    const view = this.displayed;
    if (this.ready && focus && repo && view?.repo === repo && !this.pendingFocus &&
      (!view.historyHead || view.historyHead === focus.hash) && view.hashes.has(focus.hash)) {
      this.post({
        v: PROTOCOL_VERSION, type: "focus", repositoryRoot: repo.root, focus,
        focusedChanges: focus.worktreePath ? this.worktreePage(repo, focus.worktreePath) : undefined,
      });
      return;
    }
    if (focus) this.pendingFocus = focus;
    void this.push();
  }

  private async push(): Promise<void> {
    if (!this.ready) return;
    const id = ++this.refreshId;
    const repo = this.store.snapshot;
    if (!repo) {
      this.post({ v: PROTOCOL_VERSION, type: "error", message: "No git repository found." });
      return;
    }
    const focus = this.pendingFocus;
    const current = () => id === this.refreshId && this.store.snapshot?.root === repo.root;
    let history = this.history?.repositoryRoot === repo.root ? this.history : undefined;
    if (focus && (focus.hash !== history?.focus.hash || focus.worktreePath !== history?.focus.worktreePath)) {
      history = undefined;
    }
    try {
      let page = await loadGraph(this.runner, repo.root, repo.worktrees, this.limit, history?.focus.hash);
      if (!current()) return;
      const hasFocusCommit = focus && /^[0-9a-f]{40,64}$/.test(focus.hash) && /[1-9a-f]/.test(focus.hash);
      if (hasFocusCommit && page.hasMore && !page.rows.some((row) => row.commit.hash === focus.hash)) {
        page = await loadGraph(this.runner, repo.root, repo.worktrees, this.limit, focus.hash);
        if (!current()) return;
        history = { repositoryRoot: repo.root, focus };
      }
      this.history = history;
      this.displayed = { repo, hashes: new Set(page.rows.map((row) => row.commit.hash)), historyHead: history?.focus.hash };
      this.pendingFocus = undefined;
      const worktrees: WorktreeSummary[] = repo.worktrees.map((w) => ({
        path: w.path,
        name: path.basename(w.path) || w.path,
        branch: w.branch,
        head: w.head,
        dirty: w.status?.dirtyCount ?? 0,
        ahead: w.status?.ahead ?? 0,
        behind: w.status?.behind ?? 0,
        isMain: w.isMain,
        locked: w.locked,
        prunable: w.prunable,
        hasAgents: w.agents.length > 0,
        merging: Boolean(w.status?.mergeHead),
        conflicts: w.status?.changes.some((change) => change.area === "conflict"),
      }));
      const branchWorktrees: Record<string, string> = Object.create(null);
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
        branches: repo.branches.map(({ name, kind, worktreePath }) => ({ name, kind, worktreePath })),
        branchWorktrees,
        rows: page.rows,
        laneCount: page.laneCount,
        hasMore: page.hasMore,
        focusHash: focus?.hash,
        focus,
        focusedChanges: focus?.worktreePath ? this.worktreePage(repo, focus.worktreePath) : undefined,
        historyLabel: history?.focus.label,
      });
    } catch (e) {
      if (current()) {
        this.pendingFocus = undefined;
        this.post({ v: PROTOCOL_VERSION, type: "error", message: String(e) });
      }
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
