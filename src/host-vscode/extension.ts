import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as vscode from "vscode";
import { GitOps, GitRunner, RepoStore, Worktree, workspaceGitMarkers } from "../core";
import { BASELINE_SCHEME, BaselineContentProvider, openChange } from "./diff";
import { GraphPanel } from "./graphPanel";
import { registerMergeCommands } from "./mergeCommands";
import {
  AgentsNode,
  AgentsProvider,
  BranchNode,
  BranchesProvider,
  ChangeNode,
  GroupNode,
  WorktreeNode,
  WorktreesProvider,
} from "./sidebar/views";
import { MetadataWatcher } from "../core/watchers";

type Arg = string | WorktreeNode | GroupNode | ChangeNode | BranchNode | AgentsNode | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  void vscode.commands.executeCommand("setContext", "gitWorktreeGraph.hasRepo", false);
  if (!folder) {
    return;
  }

  const runner = new GitRunner();
  const ops = new GitOps(runner);
  const store = new RepoStore(
    runner, folder.uri.fsPath, true,
    () => (vscode.workspace.workspaceFolders ?? []).slice(1).map((f) => f.uri.fsPath),
    async (root) => {
      const workspace = vscode.workspace.workspaceFolders?.find((f) => f.uri.fsPath === root);
      if (!workspace) return [];
      // One list of the workspace root. Git handles every child that already
      // has a .git file or directory, including its ignored worktrees.
      const entries = await vscode.workspace.fs.readDirectory(workspace.uri);
      const dirs = entries.filter(([, type]) => type === vscode.FileType.Directory).map(([name]) => name);
      const token = new vscode.CancellationTokenSource();
      const timeout = setTimeout(() => token.cancel(), 3000);
      try {
        return await workspaceGitMarkers(root, dirs, async (name) => {
          if (token.token.isCancellationRequested) return [];
          const base = vscode.Uri.joinPath(workspace.uri, name);
          const pattern = new vscode.RelativePattern(base, "{**/.git/HEAD,**/.git}");
          // null disables files.exclude, which normally hides .git.
          const hits = await vscode.workspace.findFiles(pattern, null, 256, token.token);
          return hits.map((uri) => uri.fsPath);
        });
      } finally {
        clearTimeout(timeout);
        token.dispose();
      }
    },
  );

  const worktreesProvider = new WorktreesProvider(store, context.extensionUri);
  const worktreesView = vscode.window.createTreeView("gitWorktreeGraph.worktrees", {
    treeDataProvider: worktreesProvider,
  });
  context.subscriptions.push(
    worktreesView,
    vscode.window.registerTreeDataProvider("gitWorktreeGraph.branches", new BranchesProvider(store)),
    vscode.window.registerTreeDataProvider("gitWorktreeGraph.agents", new AgentsProvider(store)),
    vscode.workspace.registerTextDocumentContentProvider(
      BASELINE_SCHEME,
      new BaselineContentProvider(ops),
    ),
  );

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);
  status.command = "gitWorktreeGraph.open";
  context.subscriptions.push(status);
  store.onDidChange(() => {
    const repo = store.snapshot;
    void vscode.commands.executeCommand("setContext", "gitWorktreeGraph.hasRepo", Boolean(repo));
    if (repo) {
      const dirty = store.allWorktrees.filter((w) => (w.status?.dirtyCount ?? 0) > 0).length;
      status.text = `$(git-branch) ${store.allWorktrees.length} worktrees${dirty ? ` · ${dirty} dirty` : ""}`;
      status.show();
    } else {
      status.hide();
    }
    GraphPanel.refresh();
  });

  const refresh = (reuseDiscovery = false) => store.refresh({ reuseDiscovery }).catch((e) => vscode.window.showErrorMessage(String(e)));
  context.subscriptions.push(new MetadataWatcher(store, () => void refresh(true)));
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => void refresh()),
    vscode.window.onDidChangeWindowState((s) => s.focused && void refresh()),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      const wt = owningWorktree(store, doc.uri.fsPath);
      if (wt) {
        void store.refreshWorktree(wt.path);
      }
    }),
  );

  // ----- helpers -----
  const wtOf = (arg: Arg): Worktree | undefined => {
    if (typeof arg === "string") {
      return store.findWorktree(arg);
    }
    if (!arg) {
      return undefined;
    }
    if ("wt" in arg && arg.wt) {
      return store.findWorktree(arg.wt.path);
    }
    if ("kind" in arg && arg.kind === "branch" && arg.branch.worktreePath) {
      return store.findWorktree(arg.branch.worktreePath);
    }
    if ("kind" in arg && arg.kind === "doc") {
      return store.findWorktree(arg.doc.worktreePath);
    }
    return undefined;
  };
  const pickWorktree = async (arg: Arg, placeHolder: string): Promise<Worktree | undefined> => {
    const known = wtOf(arg);
    if (known) {
      return known;
    }
    const list = store.allWorktrees;
    const pick = await vscode.window.showQuickPick(
      list.map((w) => ({ label: path.basename(w.path), description: w.branch ?? "detached", detail: w.path, w })),
      { placeHolder },
    );
    return pick?.w;
  };
  const guarded = <A extends unknown[]>(fn: (...a: A) => Promise<void>) =>
    async (...a: A) => {
      try {
        await fn(...a);
      } catch (e) {
        void vscode.window.showErrorMessage(e instanceof Error ? e.message : String(e));
      }
    };
  const changeFiles = (arg: Arg): { wt: Worktree; paths: string[] } | undefined => {
    if (arg && typeof arg === "object" && "kind" in arg) {
      if (arg.kind === "change") {
        return { wt: arg.wt, paths: [arg.change.path] };
      }
      if (arg.kind === "group") {
        return { wt: arg.wt, paths: arg.changes.map((c) => c.path) };
      }
    }
    return undefined;
  };

  const reg = (id: string, fn: (...a: never[]) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(`gitWorktreeGraph.${id}`, fn as never));

  registerMergeCommands(context, store, ops);
  reg("refresh", guarded(async () => void (await store.refresh())));
  reg("open", guarded(async () => GraphPanel.show(context, store, runner)));
  reg(
    "revealInGraph",
    guarded(async (arg: Arg) => {
      const wt = await pickWorktree(arg, "Show which worktree HEAD in the graph?");
      if (wt) {
        const repo = store.repoForWorktree(wt.path);
        if (repo) store.selectRepository(repo.root);
      }
      if (wt) GraphPanel.show(context, store, runner, {
        hash: wt.head,
        label: wt.branch ?? path.basename(wt.path),
        worktreePath: wt.path,
      });
    }),
  );
  reg(
    "revealWorktree",
    guarded(async (p: string, focus = true) => {
      const node = worktreesProvider.nodeFor(p);
      if (node) {
        await worktreesView.reveal(node, { select: true, focus, expand: focus ? 1 : false });
      }
    }),
  );
  reg(
    "openWorktreeWindow",
    guarded(async (arg: Arg) => {
      const wt = await pickWorktree(arg, "Open which worktree?");
      if (wt) {
        await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(wt.path), {
          forceNewWindow: true,
        });
      }
    }),
  );
  reg(
    "copyBranchName",
    guarded(async (node?: BranchNode | WorktreeNode) => {
      const name = node?.kind === "branch" ? node.branch.name : node?.kind === "worktree" ? wtOf(node)?.branch : null;
      if (!name) return;
      await vscode.env.clipboard.writeText(name);
      vscode.window.setStatusBarMessage("Branch name copied", 2000);
    }),
  );
  reg(
    "copyPath",
    guarded(async (arg: Arg) => {
      const wt = wtOf(arg);
      if (wt) {
        await vscode.env.clipboard.writeText(wt.path);
      }
    }),
  );

  // ----- changes -----
  reg(
    "openChange",
    guarded(async (arg: ChangeNode) => {
      await openChange(arg.wt.path, arg.change);
    }),
  );
  reg(
    "stage",
    guarded(async (arg: Arg) => {
      const t = changeFiles(arg);
      if (t) {
        await ops.stage(t.wt.path, t.paths);
        await store.refreshWorktree(t.wt.path);
      }
    }),
  );
  reg(
    "stageAll",
    guarded(async (arg: Arg) => {
      const wt = await pickWorktree(arg, "Stage all changes in which worktree?");
      if (wt) {
        await ops.stage(wt.path, ["."]);
        await store.refreshWorktree(wt.path);
      }
    }),
  );
  reg(
    "unstage",
    guarded(async (arg: Arg) => {
      const t = changeFiles(arg);
      if (t) {
        await ops.unstage(t.wt.path, t.paths);
        await store.refreshWorktree(t.wt.path);
      }
    }),
  );
  reg(
    "discard",
    guarded(async (arg: Arg) => {
      if (!arg || typeof arg !== "object" || !("kind" in arg)) {
        return;
      }
      const changes =
        arg.kind === "change" ? [arg.change] : arg.kind === "group" ? arg.changes : [];
      const wt = arg.kind === "change" || arg.kind === "group" ? arg.wt : undefined;
      if (!wt || changes.length === 0) {
        return;
      }
      const ok = await vscode.window.showWarningMessage(
        `Discard ${changes.length} change(s) in ${path.basename(wt.path)}? This cannot be undone.`,
        { modal: true },
        "Discard",
      );
      if (ok === "Discard") {
        for (const c of changes) {
          await ops.discard(wt.path, c);
        }
        await store.refreshWorktree(wt.path);
      }
    }),
  );
  reg(
    "commit",
    guarded(async (arg: Arg) => {
      const wt = await pickWorktree(arg, "Commit in which worktree?");
      if (!wt) {
        return;
      }
      const changes = wt.status?.changes ?? [];
      const hasStaged = changes.some((c) => c.area === "staged");
      if (!changes.length) {
        void vscode.window.showInformationMessage("Nothing to commit.");
        return;
      }
      let all = false;
      if (!hasStaged) {
        const ans = await vscode.window.showWarningMessage(
          "No staged changes. Stage all changes and commit?",
          { modal: true },
          "Stage All & Commit",
        );
        if (!ans) {
          return;
        }
        all = true;
      }
      const message = await vscode.window.showInputBox({
        prompt: `Commit message (${wt.branch ?? "detached"} @ ${path.basename(wt.path)})`,
        ignoreFocusOut: true,
      });
      if (!message) {
        return;
      }
      await ops.commit(wt.path, message, all);
      await store.refresh();
    }),
  );

  // ----- worktree management -----
  const createAt = async (branch: string, create: boolean, startPoint?: string) => {
    const repo = store.snapshot;
    if (!repo) {
      return;
    }
    const dirName = vscode.workspace.getConfiguration("gitWorktreeGraph").get<string>("worktreeDir", ".worktree");
    const suggested = path.join(repo.root, dirName, branch.replace(/[\\/]/g, "-"));
    const target = await vscode.window.showInputBox({
      prompt: "Worktree path",
      value: suggested,
      ignoreFocusOut: true,
    });
    if (!target) {
      return;
    }
    await ops.addWorktree(repo.root, target, { branch, create, startPoint });
    const inside = path.relative(repo.root, target);
    if (!inside.startsWith("..") && !path.isAbsolute(inside)) {
      await ensureExcluded(repo.commonDir, repo.root, target);
    }
    await store.refresh();
    const open = await vscode.window.showInformationMessage(
      `Worktree created at ${target}`,
      "Open in New Window",
    );
    if (open) {
      await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(target), {
        forceNewWindow: true,
      });
    }
  };

  reg(
    "createWorktree",
    guarded(async () => {
      const repo = store.snapshot;
      if (!repo) {
        return;
      }
      const name = await vscode.window.showInputBox({ prompt: "New branch name", ignoreFocusOut: true });
      if (!name) {
        return;
      }
      const base = await vscode.window.showQuickPick(
        repo.branches.map((b) => ({ label: b.name, description: b.kind })),
        { placeHolder: "Start point (default: current HEAD of main worktree)" },
      );
      await createAt(name, true, base?.label);
    }),
  );
  reg(
    "createWorktreeForBranch",
    guarded(async (node: BranchNode) => {
      if (node?.kind !== "branch") {
        return;
      }
      const b = node.branch;
      if (b.kind === "local") {
        await createAt(b.name, false);
      } else {
        const local = b.name.split("/").slice(1).join("/");
        await createAt(local, true, b.name);
      }
    }),
  );
  reg(
    "removeWorktree",
    guarded(async (arg: Arg) => {
      const wt = wtOf(arg);
      const repo = wt ? store.repoForWorktree(wt.path) : undefined;
      if (!repo || !wt || wt.isMain) {
        return;
      }
      const ok = await vscode.window.showWarningMessage(
        `Remove worktree ${wt.path}?${wt.status?.dirtyCount ? ` It has ${wt.status.dirtyCount} uncommitted change(s) which will be lost.` : ""}`,
        { modal: true },
        "Remove",
      );
      if (ok === "Remove") {
        if (wt.prunable) {
          await ops.pruneWorktrees(repo.root);
        } else {
          await ops.removeWorktree(repo.root, wt.path, Boolean(wt.status?.dirtyCount) || wt.locked);
        }
        await store.refresh();
      }
    }),
  );
  reg(
    "pruneWorktrees",
    guarded(async () => {
      if (store.snapshot) {
        await ops.pruneWorktrees(store.snapshot.root);
        await store.refresh();
      }
    }),
  );
  for (const lock of [true, false]) {
    reg(
      lock ? "lockWorktree" : "unlockWorktree",
      guarded(async (arg: Arg) => {
        const wt = wtOf(arg);
        if (wt && store.repoForWorktree(wt.path)) {
          await ops.lockWorktree(store.repoForWorktree(wt.path)!.root, wt.path, lock);
          await store.refresh();
        }
      }),
    );
  }

  // ----- AGENTS.md -----
  reg(
    "openAgents",
    guarded(async (node: AgentsNode) => {
      if (node?.kind === "doc") {
        await vscode.window.showTextDocument(vscode.Uri.file(node.doc.absPath), { preview: true });
      }
    }),
  );
  reg(
    "compareAgentsWithMain",
    guarded(async (node: AgentsNode) => {
      const main = node?.kind === "doc" ? store.repoForWorktree(node.doc.worktreePath)?.worktrees.find((w) => w.isMain) : undefined;
      if (node?.kind !== "doc" || !main) {
        return;
      }
      await vscode.commands.executeCommand(
        "vscode.diff",
        vscode.Uri.file(path.join(main.path, node.doc.relPath)),
        vscode.Uri.file(node.doc.absPath),
        `${node.doc.relPath}: main ↔ ${path.basename(node.doc.worktreePath)}`,
      );
    }),
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("gitWorktreeGraph.cacheBudgetMiB")) GraphPanel.refresh();
      if (e.affectsConfiguration("gitWorktreeGraph.showIgnoredAgents")) {
        void store.refresh();
      }
    }),
  );
  await refresh();
}

function owningWorktree(store: RepoStore, file: string): Worktree | undefined {
  const list = store.allWorktrees;
  return list
    .filter((w) => file === w.path || file.startsWith(w.path + path.sep))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

/** Keep a worktree placed inside the main repo out of the main worktree's status. */
async function ensureExcluded(commonDir: string, root: string, target: string): Promise<void> {
  const top = path.relative(root, target).split(path.sep)[0];
  const file = path.join(commonDir, "info", "exclude");
  let text = "";
  try {
    text = await fs.readFile(file, "utf8");
  } catch {
    await fs.mkdir(path.dirname(file), { recursive: true });
  }
  const line = `/${top}/`;
  if (!text.split("\n").some((l) => l.trim() === line || l.trim() === top)) {
    await fs.appendFile(file, `${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`);
  }
}

export function deactivate(): void {}
