# Git Worktree Graph

Open **Git Worktree Graph** in the left sidebar and choose a workspace. Search by project, name, branch or folder. Use **Switch** to change workspaces. If several repositories are available, use the repository menu above the graph.

Select a commit to inspect its files, or select a worktree badge for local changes. Click a file for a split diff preview. **Refresh** discovers new repositories and updates local changes.

The plugin is read-only and available to the daemon owner. It runs Git on the host, reads repository metadata and local changes in associated worktrees (including linked checkouts outside the workspace), and watches Git metadata while open. It needs Git on the daemon PATH. It does not use agent sessions or send code to external services.
