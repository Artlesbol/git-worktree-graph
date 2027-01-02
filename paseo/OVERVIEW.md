# Git Worktree Graph

In a workspace, choose **+ → Git Worktree Graph** to open a tab alongside your chats. If several repositories are available, use the repository menu above the graph.

Select a commit to inspect its files, or select a worktree badge for local changes. Click a file for an inline preview. **Open file** opens the working copy in Paseo or shows a Git revision if the file is gone. **Open full diff** opens a read-only patch in a separate tab. Snapshots are limited to 1 MiB. **Refresh** discovers new repositories and updates local changes.

The plugin is available to the daemon owner. It keeps up to four inactive graphs in memory for ten minutes and does not write to your repositories. It runs Git on the host, reads repository metadata and local changes in associated worktrees (including linked checkouts outside the workspace), and watches Git metadata while open. It needs Git on the daemon PATH. It does not use agent sessions or send code to external services.
