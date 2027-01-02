import { chooseCheckout } from "../core/services/checkout";
import { containsPath, openDocument, type ResolvedChange } from "../core/services/document";
import * as path from "node:path";
import { GraphPage, CommitDetails, DiffPreview, GitRunner, Repo, RepoStore, loadCommitDetails, loadGraph, readDiffPreview } from "../core";
import {
  BranchPreferences,
  COMMIT_FILE_PAGE_SIZE,
  ChangeTarget,
  DEFAULT_BRANCH_PREFERENCES,
  GraphFocus,
  HostMessage,
  PROTOCOL_VERSION,
  WorktreeChangePage,
  WorktreeSummary,
  branchKey,
  WebviewMessage,
  parseWebviewMessage,
} from "./messages";
import { ByteLru, DEFAULT_CACHE_BUDGET_MIB, cacheBudgets } from "./memoryCache";

const DEFAULT_BUDGETS = cacheBudgets(DEFAULT_CACHE_BUDGET_MIB);

export class GraphSession {
  private readonly versions = new WeakMap<Repo, number>();
  private nextVersion = 0;
  private limit: number;
  private ready = false;
  private refreshId = 0;
  private pendingFocus?: GraphFocus;
  private history?: { repositoryRoot: string; focus: GraphFocus };
  protected displayed?: { repo: Repo; parents: Map<string, string[]>; historyHead?: string };
  private readonly commitDetails = new ByteLru<CommitDetails>(DEFAULT_BUDGETS.fileLists, 24);
  private readonly pendingFiles = new Map<string, Promise<CommitDetails>>();
  private readonly diffs = new ByteLru<DiffPreview>(DEFAULT_BUDGETS.previews, 12);
  private livePreview?: { key: string; expires: number };
  private worktreeRevision = 0;
  private prefetching = 0;
  private previewId = 0;
  private previewRun?: { key: string; controller: AbortController; preview: Promise<DiffPreview> };
  protected readonly branchViews: Record<string, BranchPreferences>;

  constructor(
    protected readonly store: RepoStore,
    private readonly runner: GitRunner,
    private readonly post: (message: HostMessage) => void,
    private readonly pageSize = () => 250,
    private readonly budget = () => DEFAULT_CACHE_BUDGET_MIB,
    preferences: Record<string, BranchPreferences> = {},
    private readonly pages?: ByteLru<GraphPage>,
  ) {
    this.limit = this.pageSize();
    this.branchViews = preferences;
  }

  dispose(): void {
    this.ready = false;
    this.previewRun?.controller.abort();
    this.refreshId++;
  }

  refresh(): void {
    this.invalidateWorkingDiff();
    void this.push();
  }

  protected persistPreferences(): void {}
  protected reveal(_path: string): void {}
  protected async hostAction(_msg: WebviewMessage, _repo: Repo | null): Promise<void> {}

  async onMessage(raw: unknown): Promise<void> {
    const msg = parseWebviewMessage(raw);
    const repo = this.store.snapshot;
    if (!msg) {
      return;
    }
    try {
      switch (msg.type) {
        case "ready": {
          this.ready = true;
          await this.push();
          break;
        }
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
            this.reveal(wt.path);
          }
          break;
        }
        case "focusBranch": {
          const branch = repo?.branches.find((b) => b.name === msg.name && b.kind === msg.kind);
          if (branch) {
            this.requestFocus({ hash: branch.tip, label: branch.name, worktreePath: branch.worktreePath ?? undefined });
            if (branch.worktreePath) {
              this.reveal(branch.worktreePath);
            }
          }
          break;
        }
        case "toggleFollowBranch": {
          const branch = repo?.branches.find((b) => b.name === msg.name && b.kind === msg.kind);
          if (!repo || !branch) break;
          const preferences = this.branchPreferences(repo);
          const key = branchKey(branch);
          const followed = preferences.followed.includes(key)
            ? preferences.followed.filter((entry) => entry !== key)
            : [...preferences.followed, key];
          this.updateBranchPreferences(repo, { ...preferences, followed, followedOnly: Boolean(followed.length) && preferences.followedOnly });
          break;
        }
        case "setFollowedOnly":
        case "setShowRemote": {
          if (!repo) break;
          const preferences = this.branchPreferences(repo);
          if (msg.type === "setFollowedOnly") {
            this.updateBranchPreferences(repo, { ...preferences, followedOnly: Boolean(preferences.followed.length) && msg.enabled });
          } else {
            this.updateBranchPreferences(repo, { ...preferences, showRemote: msg.enabled });
          }
          break;
        }
        case "worktreeChanges": {
          if (repo) {
            this.post({ v: PROTOCOL_VERSION, type: "worktreeChanges", ...this.worktreePage(repo, msg.path) });
          }
          break;
        }
        case "loadMore":
          this.limit += this.pageSize();
          await this.push();
          break;
        case "commitFiles":
          if (repo && this.displayed?.repo === repo && this.displayed.parents.has(msg.hash)) await this.publishCommitFiles(repo, msg.hash, msg.offset ?? 0);
          break;
        case "prefetchCommit":
          if (repo && this.displayed?.repo === repo && this.displayed.parents.has(msg.hash) && this.prefetching < 2) {
            this.prefetching++;
            try {
              await this.publishCommitFiles(repo, msg.hash, 0, true);
            } catch {
              // A speculative read must not interrupt the graph.
            } finally {
              this.prefetching--;
            }
          }
          break;
        case "fileDiff":
          if (repo) await this.previewDiff(repo, msg.target, msg.request);
          break;
        default:
          await this.hostAction(msg, repo);
      }
    } catch (e) {
      this.post({ v: PROTOCOL_VERSION, type: "error", message: String(e) });
    }
  }

  private branchPreferences(repo: Repo): BranchPreferences {
    return this.branchViews[repo.root] ?? DEFAULT_BRANCH_PREFERENCES;
  }

  private updateBranchPreferences(repo: Repo, next: BranchPreferences): void {
    const previous = this.branchPreferences(repo);
    this.branchViews[repo.root] = next;
    this.persistPreferences();
    this.post({ v: PROTOCOL_VERSION, type: "branchPreferences", repositoryRoot: repo.root, preferences: next });
    if (previous.followedOnly || next.followedOnly || previous.showRemote !== next.showRemote) {
      this.history = undefined;
      this.displayed = undefined;
      void this.push();
    }
  }

  private worktreePage(repo: Repo, worktreePath: string): WorktreeChangePage {
    const changes = repo.worktrees.find((wt) => wt.path === worktreePath)?.status?.changes ?? [];
    return { path: worktreePath, changes: changes.slice(0, 50), total: changes.length };
  }

  private detailsForCommit(repo: Repo, hash: string): Promise<CommitDetails> {
    const key = `${repo.commonDir}:${hash}`;
    const cached = this.commitDetails.get(key);
    if (cached) return Promise.resolve(cached);
    const pending = this.pendingFiles.get(key);
    if (pending) return pending;
    const request = loadCommitDetails(this.runner, repo.root, hash).then((details) => {
      this.commitDetails.set(key, details);
      return details;
    }).finally(() => this.pendingFiles.delete(key));
    this.pendingFiles.set(key, request);
    return request;
  }

  private async publishCommitFiles(repo: Repo, hash: string, requestedOffset: number, prefetched = false): Promise<void> {
    const { files, message, people } = await this.detailsForCommit(repo, hash);
    if (this.store.snapshot?.root !== repo.root) return;
    const page = Math.floor(requestedOffset / COMMIT_FILE_PAGE_SIZE);
    const lastPage = Math.max(0, Math.ceil(files.length / COMMIT_FILE_PAGE_SIZE) - 1);
    const offset = Math.min(page, lastPage) * COMMIT_FILE_PAGE_SIZE;
    this.post({
      v: PROTOCOL_VERSION, type: "commitFiles", hash, repositoryRoot: repo.root,
      files: files.slice(offset, offset + COMMIT_FILE_PAGE_SIZE), offset, total: files.length, prefetched, message, people,
    });
  }

  protected async resolveChange(repo: Repo, target: ChangeTarget): Promise<ResolvedChange | undefined> {
    if (target.kind === "commit") {
      if (this.displayed?.repo !== repo || !this.displayed.parents.has(target.hash)) return;
      const { files } = await this.detailsForCommit(repo, target.hash);
      const file = files.find((f) => f.path === target.path);
      return file && { kind: "commit", root: repo.root, hash: target.hash, file };
    }
    const worktree = repo.worktrees.find((wt) => wt.path === target.worktreePath);
    const change = worktree?.status?.changes.find((c) => c.path === target.path && c.area === target.area);
    return worktree && change ? { kind: "worktree", root: worktree.path, change } : undefined;
  }

  async document(target: ChangeTarget, workspace: string, diff: boolean) {
    const repo = this.store.snapshot;
    const view = this.displayed;
    const resolved = repo && await this.resolveChange(repo, target);
    if (!repo || !resolved || this.store.snapshot !== repo || view?.repo !== repo) {
      throw new Error("Change unavailable. Refresh the graph and try again.");
    }
    const checkout = resolved.kind === "worktree" ? resolved.root
      : chooseCheckout(repo.worktrees, resolved.hash, view.parents, target.worktreePath,
        file => containsPath(workspace, file));
    return openDocument(this.runner, resolved, checkout, diff);
  }

  private invalidateWorkingDiff(): void {
    if (this.livePreview) this.diffs.delete(this.livePreview.key);
    this.livePreview = undefined;
    this.worktreeRevision++;
  }

  private async previewDiff(repo: Repo, requested: ChangeTarget, request: number): Promise<void> {
    const id = ++this.previewId;
    try {
      const target = await this.resolveChange(repo, requested);
      if (id !== this.previewId || this.store.snapshot?.root !== repo.root) return;
      if (!target) throw new Error("This change is no longer available. Refresh to update the file list.");
      const worktree = target.kind === "worktree";
      const revision = this.worktreeRevision;
      const key = target.kind === "commit"
        ? JSON.stringify(["commit", repo.commonDir, target.hash, target.file.path])
        : JSON.stringify(["tree", target.root, target.change.area, target.change.path, revision]);
      const reusable = !worktree || (this.livePreview?.key === key && Date.now() < this.livePreview.expires);
      let preview = reusable ? this.diffs.get(key) : undefined;
      if (!preview) {
        if (this.previewRun?.key !== key) {
          this.previewRun?.controller.abort();
          const controller = new AbortController();
          const input = target.kind === "commit" ? { ...target.file, hash: target.hash } : target.change;
          const read = readDiffPreview(this.runner, target.root, input, controller.signal);
          const running = { key, controller, preview: read };
          this.previewRun = running;
          void read.finally(() => {
            if (this.previewRun === running) this.previewRun = undefined;
          }).catch(() => undefined);
        }
        preview = await this.previewRun.preview;
        if (id !== this.previewId) return;
        if (!worktree) {
          this.diffs.set(key, preview);
        } else if (revision === this.worktreeRevision) {
          if (this.livePreview) this.diffs.delete(this.livePreview.key);
          this.livePreview = { key, expires: Date.now() + 2000 };
          this.diffs.set(key, preview);
        }
      } else if (this.previewRun?.key !== key) {
        this.previewRun?.controller.abort();
      }
      if (this.store.snapshot?.root === repo.root) this.post({ v: PROTOCOL_VERSION, type: "fileDiff", request, preview });
    } catch (error) {
      if (id === this.previewId && this.ready) {
        this.post({ v: PROTOCOL_VERSION, type: "fileDiff", request, error: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  protected requestFocus(focus?: GraphFocus): void {
    const repo = this.store.snapshot;
    const view = this.displayed;
    if (this.ready && focus && repo && view?.repo === repo && !this.pendingFocus &&
      (!view.historyHead || view.historyHead === focus.hash) && view.parents.has(focus.hash)) {
      this.post({
        v: PROTOCOL_VERSION, type: "focus", repositoryRoot: repo.root, focus,
        focusedChanges: focus.worktreePath ? this.worktreePage(repo, focus.worktreePath) : undefined,
      });
      return;
    }
    if (focus) this.pendingFocus = focus;
    void this.push();
  }

  // Store refreshes replace Repo objects. Switching the selection preserves them.
  private async page(repo: Repo, head: string | undefined, showRemote: boolean, branchTips?: string[]) {
    const read = () => loadGraph(this.runner, repo.root, repo.worktrees, this.limit, head, { branchTips, showRemote });
    if (!this.pages) return read();
    if (!this.versions.has(repo)) this.versions.set(repo, ++this.nextVersion);
    const key = JSON.stringify([this.versions.get(repo), this.limit, head, showRemote, branchTips]);
    const cached = this.pages.get(key);
    if (cached) return cached;
    const result = await read();
    this.pages.set(key, result);
    return result;
  }

  private async push(): Promise<void> {
    if (!this.ready) return;
    const budgets = cacheBudgets(this.budget());
    this.commitDetails.resize(budgets.fileLists);
    this.diffs.resize(budgets.previews);
    const id = ++this.refreshId;
    const repo = this.store.snapshot;
    if (!repo) {
      this.post({ v: PROTOCOL_VERSION, type: "error", message: "No git repository found." });
      return;
    }
    const focus = this.pendingFocus;
    const preferences = this.branchPreferences(repo);
    const branches = preferences.showRemote ? repo.branches : repo.branches.filter((branch) => branch.kind === "local");
    const selected = new Set(preferences.followed);
    const branchTips = preferences.followedOnly ? branches.filter((branch) => selected.has(branchKey(branch))).map((branch) => branch.tip) : undefined;
    const current = () => id === this.refreshId && this.store.snapshot?.root === repo.root;
    let history = this.history?.repositoryRoot === repo.root ? this.history : undefined;
    if (focus && (focus.hash !== history?.focus.hash || focus.worktreePath !== history?.focus.worktreePath)) {
      history = undefined;
    }
    try {
      let page = await this.page(repo, history?.focus.hash, preferences.showRemote, branchTips);
      if (!current()) return;
      const hasFocusCommit = focus && /^[0-9a-f]{40,64}$/.test(focus.hash) && /[1-9a-f]/.test(focus.hash);
      if (hasFocusCommit && (page.hasMore || preferences.followedOnly) && !page.rows.some((row) => row.commit.hash === focus.hash)) {
        page = await this.page(repo, focus.hash, preferences.showRemote);
        if (!current()) return;
        history = { repositoryRoot: repo.root, focus };
      }
      this.history = history;
      const parents = new Map(page.rows.map(({ commit }) => [commit.hash, commit.parents]));
      this.displayed = { repo, parents, historyHead: history?.focus.hash };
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
        branchPreferences: preferences,
        branches: branches.map(({ name, kind, worktreePath }) => ({ name, kind, worktreePath })),
        branchWorktrees,
        rows: page.rows,
        laneCount: page.laneCount,
        hasMore: page.hasMore,
        focusHash: focus?.hash,
        focus,
        focusedChanges: focus?.worktreePath ? this.worktreePage(repo, focus.worktreePath) : undefined,
        historyLabel: history?.focus.label,
        cachePageBytes: budgets.pages,
      });
    } catch (e) {
      if (current()) {
        this.pendingFocus = undefined;
        this.post({ v: PROTOCOL_VERSION, type: "error", message: String(e) });
      }
    }
  }

}
