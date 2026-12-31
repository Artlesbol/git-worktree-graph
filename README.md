# Git Worktree Graph

VS Code extension that shows a Git Graph-style view, marks which branches have a worktree, and lets you inspect and edit the uncommitted changes in those worktrees.

## Features (current skeleton)

- Open a dedicated panel from the command palette: **Git Worktree Graph: Open Git Worktree Graph**
- List local branches and mark whether each branch has a worktree
- Show dirty state and changed-file counts for each worktree
- Open a worktree's staged / unstaged / untracked files
- Open a diff whose right-hand side is the real file on disk, so it can be edited and saved
- Open the worktree folder in a new window

Graph layout, commit details, and in-panel stage/commit actions are planned next.

## Develop

```bash
npm install
npm run compile
```

Then open this folder in VS Code / Cursor and press `F5` to launch an Extension Development Host.

## Requirements

- VS Code `^1.85.0`
- `git` available on `PATH`
