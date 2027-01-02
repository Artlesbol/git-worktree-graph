# Git Worktree Graph

Explore Git history and linked worktrees in VS Code or Paseo.

## Paseo plugin

Use Paseo 0.23.2 or newer with Git on the daemon host. From a local checkout on that host, run the following commands in the repository root.

```sh
npm ci
npm --prefix paseo ci
npm run build:paseo
paseo plugin add "$PWD/paseo"
```

In the workspace tab bar, choose **+ → Git Worktree Graph**. The graph uses this workspace automatically. Use the repository dropdown to switch between discovered repositories.

The graph is available to the daemon owner. Select a commit or a worktree badge, then click a file to expand the inline preview. **Open file** opens the working copy in Paseo’s editor. When the file no longer exists, the plugin tries to show a read-only Git revision. **Open full diff** opens a separate tab for the selected file. These snapshots show up to 1 MiB and stay in memory. Reopen from the graph to update a snapshot or recover one that expired.

The daemon keeps up to four idle workspace graphs for ten minutes. Returning to a tab restores its selected repository, expanded commit and scroll offset. When reopened after 30 seconds the selected repository revalidates in the background. The graph watches Git metadata for the selected repository. Use **Refresh** to pick up working file edits and newly added repositories immediately.

The graph shows the first 50 local changes per worktree. A plain workspace folder is checked for direct child repositories. Inside repositories, Git also discovers nested repositories and linked worktrees, including checkouts outside the workspace.

The local installation uses the generated files in this checkout. After source changes, run `npm run build:paseo` and `paseo plugin reload git-worktree-graph`. Run `paseo plugin ls git-worktree-graph` to check status and `paseo plugin logs git-worktree-graph` for diagnostics.

## VS Code extension

- **Discovery is pure git.** Worktrees are found via `git worktree list --porcelain -z` from the main repository's metadata, so worktrees under a gitignored `.worktree/`, outside the repo, or behind symlinks are all found. Opening any worktree resolves to the same repository.
- **Multiple repositories.** Open a parent folder even if it has no Git repository of its own. The extension asks the editor for Git markers in plain folders, then verifies each candidate with Git. It also finds initialized submodules and independent repositories under Git roots, including ignored ones. Worktrees sharing a Git common directory appear under one repository in the sidebar. Select a repository in the graph to see its branches and commits.
- **Sidebar** (Activity Bar → *Worktree Graph*)
  - **Worktrees**: branch, dirty count, ahead/behind, locked/stale state; expandable Staged / Changes / Untracked / Conflicts. Click a change to open a diff whose right side is the **real file on disk** (editable). Stage / unstage / discard / commit, open in a new window, lock/unlock, remove, prune.
  - **Branches**: local & remote, with a marker for branches that already have a worktree; create a worktree from any branch.
  - **AGENTS.md**: per worktree, classified `tracked` / `untracked` / `ignored` (local only, with the ignoring rule), plus comparison with the main worktree's copy.
- **Graph** (`Worktree Graph: Open Graph`): lane-based commit graph (virtualised), branch/tag badges, worktree HEAD markers, worktrees with a checked-out branch highlighted, commit file list with diffs.
- **`gwg` CLI** reuses the same core: `gwg worktrees|branches|agents [path]` prints JSON — handy for scripts and agents.

## Reading the graph

Drag a header divider to resize adjacent columns. Double-click the divider to restore their default widths. With a divider focused, use the arrow keys to resize, hold Shift for one-pixel steps, or press Enter to reset. Each workspace remembers its column widths.

Click a commit to expand its details across the four columns beside the graph. The card shows the full message and both Git identities with timestamps. Identical author and committer details share a line. Each file shows its total additions and deletions, even when the inline diff is truncated. Git marks binary changes separately.

**Open file** opens the current working copy in the editor and selects it in Explorer. Commit details opened from a worktree use that checkout. For other commits, the graph looks for the nearest checked-out branch in the displayed history. If the file is gone, the editor shows its read-only Git revision and Explorer selects the closest remaining folder in the workspace. **Open full diff** keeps the original revision comparison.

## Architecture

```
src/core/          pure Node, no vscode: GitRunner, parsers, RepoStore, services, GitOps
src/protocol/      typed + validated Host <-> Webview messages
src/host-vscode/   TreeViews, diff provider, graph panel, metadata watcher, commands
src/webview/       Preact + Vite graph UI
src/cli.ts         gwg
test/              vitest; integration tests run against real temporary git repos
```

Refresh does not rely on VS Code file watchers (which skip ignored dirs). The host watches git metadata
(`<common-dir>/worktrees`, `HEAD`, `refs`, `index`, per-worktree `HEAD`/`index`), and also refreshes on file save, window focus and manually.

Opening a workspace, changing workspace folders, returning to the window or choosing **Refresh** discovers new repositories. Metadata changes reuse the current repository list.

- In a plain workspace folder, direct child repositories are checked independently. Editor searches inside the remaining folders share a three-second time budget, with up to 256 hits per group.
- Inside a Git worktree, the extension checks the untracked directories Git reports and up to two further directory levels. It skips automatic expansion of groups with more than 256 children, `node_modules` and `.venv`.
- Add a skipped repository as a workspace folder to include it explicitly. Git's registered worktrees and initialized submodules are independent of these limits.

## Settings

| Setting | Default | |
|---|---|---|
| `gitWorktreeGraph.worktreeDir` | `.worktree` | Where new worktrees are created (relative to the main root). A worktree created inside the repo is added to `.git/info/exclude`. |
| `gitWorktreeGraph.showIgnoredAgents` | `true` | Show ignored (local-only) AGENTS.md files. |
| `gitWorktreeGraph.graphPageSize` | `1000` | Commits per graph page. |

## Develop

```bash
npm install
npm run check     # typecheck host + webview
npm test          # vitest
npm run compile   # esbuild (host, cli) + vite (webview)
npm run package   # .vsix
```

Press F5 in VS Code to launch the Extension Development Host.

## License

MIT
