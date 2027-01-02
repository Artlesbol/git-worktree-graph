# Git Worktree Graph

In a workspace, choose **+ → Git Worktree Graph** to open a tab alongside your chats. If several repositories are available, use the repository menu above the graph.

Select a commit to inspect its files, or select a worktree badge for local changes. Click a file for a split diff preview. **Refresh** discovers new repositories and updates local changes.

The plugin is read-only and available to the daemon owner. It runs Git on the host, reads repository metadata and local changes in associated worktrees (including linked checkouts outside the workspace), and watches Git metadata while open. It needs Git on the daemon PATH. It does not use agent sessions or send code to external services.
