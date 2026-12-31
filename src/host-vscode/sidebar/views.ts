import * as path from "node:path";
import * as vscode from "vscode";
import { AgentsDoc, Branch, ChangeArea, FileChange, Repo, RepoStore, Worktree } from "../../core";

export type WtNode = RepositoryNode | WorktreeNode | GroupNode | ChangeNode;

class RepositoryNode {
  readonly kind = "repository" as const;
  readonly children: WorktreeNode[];
  constructor(readonly repo: Repo, readonly index: number) {
    this.children = repo.worktrees.map((wt) => new WorktreeNode(wt));
  }
}

export class WorktreeNode {
  readonly kind = "worktree" as const;
  constructor(readonly wt: Worktree) {}
}
export class GroupNode {
  readonly kind = "group" as const;
  constructor(
    readonly wt: Worktree,
    readonly area: ChangeArea,
    readonly changes: FileChange[],
  ) {}
}
export class ChangeNode {
  readonly kind = "change" as const;
  constructor(
    readonly wt: Worktree,
    readonly change: FileChange,
  ) {}
}

const GROUP_LABEL: Record<ChangeArea, string> = {
  conflict: "Conflicts",
  staged: "Staged Changes",
  unstaged: "Changes",
  untracked: "Untracked",
};
const GROUP_ORDER: ChangeArea[] = ["conflict", "staged", "unstaged", "untracked"];

export function worktreeLabel(wt: Worktree): string {
  return wt.isMain ? `${path.basename(wt.path)} (main)` : path.basename(wt.path);
}

function worktreeIcon(wt: Worktree): vscode.ThemeIcon {
  if (wt.prunable) return new vscode.ThemeIcon("warning");
  if (wt.locked) return new vscode.ThemeIcon("lock");
  return new vscode.ThemeIcon(wt.isMain ? "git-commit" : "git-branch");
}

abstract class BaseProvider<T> implements vscode.TreeDataProvider<T> {
  protected readonly emitter = new vscode.EventEmitter<T | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  constructor(protected readonly store: RepoStore) {
    store.onDidChange(() => this.emitter.fire(undefined));
  }
  abstract getTreeItem(element: T): vscode.TreeItem;
  abstract getChildren(element?: T): T[] | Promise<T[]>;
}

export class WorktreesProvider extends BaseProvider<WtNode> {
  private readonly repositoryIcon: { light: vscode.Uri; dark: vscode.Uri };
  private source?: readonly Repo[];
  private repositories: RepositoryNode[] = [];
  private worktreeNodes = new Map<string, { node: WorktreeNode; parent: RepositoryNode }>();

  constructor(store: RepoStore, extensionUri: vscode.Uri) {
    super(store);
    this.repositoryIcon = {
      light: vscode.Uri.joinPath(extensionUri, "media", "folder-git-light.svg"),
      dark: vscode.Uri.joinPath(extensionUri, "media", "folder-git-dark.svg"),
    };
  }

  private syncNodes(): void {
    const repos = this.store.repositories;
    if (repos === this.source) return;
    this.source = repos;
    this.repositories = repos.map((repo, index) => new RepositoryNode(repo, index));
    this.worktreeNodes = new Map(this.repositories.flatMap((parent) =>
      parent.children.map((node) => [node.wt.path, { node, parent }] as const),
    ));
  }

  nodeFor(worktreePath: string): WorktreeNode | undefined {
    this.syncNodes();
    return this.worktreeNodes.get(worktreePath)?.node;
  }

  getParent(element: WtNode): WtNode | undefined {
    if (element.kind === "repository") return undefined;
    const found = this.worktreeNodes.get(element.wt.path);
    if (element.kind === "worktree") return found?.parent;
    if (element.kind === "group") return found?.node;
    return new GroupNode(element.wt, element.change.area, element.wt.status?.changes.filter((c) => c.area === element.change.area) ?? []);
  }

  getChildren(element?: WtNode): WtNode[] {
    this.syncNodes();
    if (!element) return this.repositories;
    if (element.kind === "repository") return element.children;
    if (element.kind === "worktree") {
      const changes = element.wt.status?.changes ?? [];
      return GROUP_ORDER.flatMap((area) => {
        const list = changes.filter((c) => c.area === area);
        return list.length ? [new GroupNode(element.wt, area, list)] : [];
      });
    }
    if (element.kind === "group") {
      return element.changes.map((c) => new ChangeNode(element.wt, c));
    }
    return [];
  }

  getTreeItem(node: WtNode): vscode.TreeItem {
    if (node.kind === "repository") {
      const { repo } = node;
      const dirty = repo.worktrees.filter((wt) => (wt.status?.dirtyCount ?? 0) > 0).length;
      const item = new vscode.TreeItem(
        path.basename(repo.root) || repo.root,
        node.index === 0 || dirty
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.Collapsed,
      );
      item.id = `repo:${repo.root}`;
      const count = repo.worktrees.length;
      item.description = `${count} worktree${count === 1 ? "" : "s"}${dirty ? ` · ${dirty} dirty` : ""}`;
      item.iconPath = this.repositoryIcon;
      item.tooltip = repo.root;
      return item;
    }
    if (node.kind === "worktree") {
      const wt = node.wt;
      const dirty = wt.status?.dirtyCount ?? 0;
      const item = new vscode.TreeItem(
        worktreeLabel(wt),
        dirty > 0 ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed,
      );
      const ref = wt.bare ? "bare" : wt.branch ?? `detached ${wt.head.slice(0, 7)}`;
      const sync = wt.status
        ? `${wt.status.ahead ? ` ↑${wt.status.ahead}` : ""}${wt.status.behind ? ` ↓${wt.status.behind}` : ""}`
        : "";
      item.description = `${ref}${dirty ? ` · ${dirty} changed` : ""}${sync}${wt.locked ? " · locked" : ""}${wt.prunable ? " · stale" : ""}${wt.status?.mergeHead ? " · merging" : ""}`;
      item.iconPath = worktreeIcon(wt);
      item.tooltip = new vscode.MarkdownString(
        `**${wt.path}**\n\n${ref}${wt.lockReason ? `\n\nlocked: ${wt.lockReason}` : ""}${wt.prunableReason ? `\n\n${wt.prunableReason}` : ""}`,
      );
      item.contextValue = wt.prunable
        ? "worktree.prunable"
        : wt.isMain
          ? "worktree.main"
          : wt.locked
            ? "worktree.locked"
            : "worktree.linked";
      if (!wt.branch) item.contextValue += ".noBranch";
      if (wt.status?.mergeHead) item.contextValue += ".merging";
      if (dirty === 0) {
        item.collapsibleState = vscode.TreeItemCollapsibleState.None;
      }
      item.resourceUri = undefined;
      item.id = `wt:${wt.path}`;
      item.command = {
        command: "gitWorktreeGraph.revealInGraph",
        title: "Show in Graph",
        arguments: [node],
      };
      return item;
    }
    if (node.kind === "group") {
      const item = new vscode.TreeItem(
        `${GROUP_LABEL[node.area]} (${node.changes.length})`,
        vscode.TreeItemCollapsibleState.Expanded,
      );
      item.id = `grp:${node.wt.path}:${node.area}`;
      item.contextValue = `group.${node.area}`;
      return item;
    }
    const c = node.change;
    const item = new vscode.TreeItem(path.basename(c.path), vscode.TreeItemCollapsibleState.None);
    item.id = `chg:${node.wt.path}:${c.area}:${c.path}`;
    item.description = `${path.dirname(c.path) === "." ? "" : path.dirname(c.path)}  ${c.code}`.trim();
    item.tooltip = `${c.origPath ? `${c.origPath} → ` : ""}${c.path}`;
    item.contextValue = `change.${c.area}`;
    item.iconPath = new vscode.ThemeIcon(
      c.code === "D" ? "diff-removed" : c.code === "A" || c.code === "?" ? "diff-added" : "diff-modified",
    );
    item.command = {
      command: "gitWorktreeGraph.openChange",
      title: "Open Change",
      arguments: [node],
    };
    return item;
  }
}

// ---------------- Branches ----------------

export type BranchNode =
  | { kind: "root"; label: "Local" | "Remote"; branches: Branch[] }
  | { kind: "branch"; branch: Branch };

export class BranchesProvider extends BaseProvider<BranchNode> {
  getChildren(element?: BranchNode): BranchNode[] {
    const repo = this.store.snapshot;
    if (!repo) {
      return [];
    }
    if (!element) {
      return [
        { kind: "root", label: "Local", branches: repo.branches.filter((b) => b.kind === "local") },
        { kind: "root", label: "Remote", branches: repo.branches.filter((b) => b.kind === "remote") },
      ];
    }
    if (element.kind === "root") {
      return element.branches.map((branch) => ({ kind: "branch", branch }));
    }
    return [];
  }

  getTreeItem(node: BranchNode): vscode.TreeItem {
    if (node.kind === "root") {
      const item = new vscode.TreeItem(
        `${node.label} (${node.branches.length})`,
        node.label === "Local"
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.Collapsed,
      );
      item.id = `br-root:${node.label}`;
      return item;
    }
    const b = node.branch;
    const item = new vscode.TreeItem(b.name, vscode.TreeItemCollapsibleState.None);
    item.id = `br:${b.kind}:${b.name}`;
    if (b.worktreePath) {
      item.description = `worktree: ${path.basename(b.worktreePath)}`;
      item.iconPath = new vscode.ThemeIcon("git-branch", new vscode.ThemeColor("charts.green"));
      item.contextValue = "branch.wt";
      item.tooltip = b.worktreePath;
    } else {
      item.description = b.upstream ? `→ ${b.upstream}` : "";
      item.iconPath = new vscode.ThemeIcon(b.kind === "remote" ? "cloud" : "git-branch");
      item.contextValue = b.kind === "remote" ? "branch.nowt.remote" : "branch.nowt";
    }
    return item;
  }
}

// ---------------- AGENTS.md ----------------

export type AgentsNode =
  | { kind: "wt"; wt: Worktree; docs: AgentsDoc[] }
  | { kind: "doc"; doc: AgentsDoc };

export class AgentsProvider extends BaseProvider<AgentsNode> {
  getChildren(element?: AgentsNode): AgentsNode[] {
    const repo = this.store.snapshot;
    if (!repo) {
      return [];
    }
    const showIgnored = vscode.workspace
      .getConfiguration("gitWorktreeGraph")
      .get<boolean>("showIgnoredAgents", true);
    const filter = (docs: AgentsDoc[]) => docs.filter((d) => showIgnored || d.state !== "ignored");
    if (!element) {
      return this.store.allWorktrees.map((wt) => ({ kind: "wt" as const, wt, docs: filter(wt.agents) }));
    }
    if (element.kind === "wt") {
      return element.docs.map((doc) => ({ kind: "doc" as const, doc }));
    }
    return [];
  }

  getTreeItem(node: AgentsNode): vscode.TreeItem {
    if (node.kind === "wt") {
      const item = new vscode.TreeItem(
        worktreeLabel(node.wt),
        node.docs.length ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None,
      );
      item.id = `ag-wt:${node.wt.path}`;
      item.description = node.docs.length ? `${node.docs.length} file(s)` : "no AGENTS.md";
      item.iconPath = node.docs.length ? worktreeIcon(node.wt) : new vscode.ThemeIcon("warning");
      return item;
    }
    const d = node.doc;
    const item = new vscode.TreeItem(d.relPath, vscode.TreeItemCollapsibleState.None);
    item.id = `ag:${d.worktreePath}:${d.relPath}`;
    const parts: string[] = [d.state === "ignored" ? "local only (ignored)" : d.state];
    if (d.diffVsMain && d.diffVsMain !== "same") {
      parts.push(d.diffVsMain === "modified" ? "differs from main" : "missing in main");
    }
    item.description = parts.join(" · ");
    item.tooltip = d.ignoreRule ? `Ignored by ${d.ignoreRule}\n${d.absPath}` : d.absPath;
    item.iconPath = new vscode.ThemeIcon(
      d.state === "tracked" ? "book" : d.state === "untracked" ? "new-file" : "eye-closed",
    );
    item.contextValue = d.diffVsMain === "modified" ? "agents.modified" : "agents";
    item.command = { command: "gitWorktreeGraph.openAgents", title: "Open", arguments: [node] };
    return item;
  }
}
