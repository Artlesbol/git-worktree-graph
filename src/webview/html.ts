import { RepoSnapshot } from "../git/types";

export function renderPanelHtml(snapshot: RepoSnapshot | null, error: string | null): string {
  const payload = JSON.stringify({ snapshot, error }).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    :root {
      color-scheme: light dark;
    }
    body {
      margin: 0;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
    }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 10px 14px;
      border-bottom: 1px solid var(--vscode-panel-border);
    }
    h1 {
      margin: 0;
      font-size: 13px;
      font-weight: 600;
    }
    button {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border: none;
      padding: 4px 10px;
      cursor: pointer;
    }
    button.secondary {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    main {
      display: grid;
      grid-template-columns: 280px 1fr 320px;
      min-height: calc(100vh - 46px);
    }
    section {
      border-right: 1px solid var(--vscode-panel-border);
      overflow: auto;
    }
    section:last-child {
      border-right: none;
    }
    h2 {
      margin: 0;
      padding: 8px 12px;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--vscode-descriptionForeground);
      border-bottom: 1px solid var(--vscode-panel-border);
    }
    .row, .commit, .change {
      padding: 7px 12px;
      border-bottom: 1px solid var(--vscode-panel-border);
      cursor: pointer;
    }
    .row:hover, .commit:hover, .change:hover {
      background: var(--vscode-list-hoverBackground);
    }
    .row.active, .change.active {
      background: var(--vscode-list-activeSelectionBackground);
      color: var(--vscode-list-activeSelectionForeground);
    }
    .muted {
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
    }
    .badge {
      display: inline-block;
      margin-left: 6px;
      padding: 0 6px;
      border-radius: 8px;
      font-size: 11px;
      background: var(--vscode-badge-background);
      color: var(--vscode-badge-foreground);
    }
    .empty, .error {
      padding: 16px 12px;
    }
    .error {
      color: var(--vscode-errorForeground);
    }
    .actions {
      display: flex;
      gap: 8px;
      padding: 8px 12px;
    }
    code {
      font-family: var(--vscode-editor-font-family);
    }
  </style>
</head>
<body>
  <header>
    <h1>Git Worktree Graph</h1>
    <button id="refresh">Refresh</button>
  </header>
  <div id="app"></div>
  <script>
    const vscode = acquireVsCodeApi();
    const state = ${payload};

    const app = document.getElementById("app");
    document.getElementById("refresh").addEventListener("click", () => {
      vscode.postMessage({ type: "refresh" });
    });

    if (state.error) {
      app.innerHTML = '<div class="error"></div>';
      app.firstChild.textContent = state.error;
    } else if (!state.snapshot) {
      app.innerHTML = '<div class="empty">Open a Git repository to view branches and worktrees.</div>';
    } else {
      render(state.snapshot);
    }

    function render(snapshot) {
      let selectedBranch = snapshot.branches.find((branch) => branch.worktreePath) || snapshot.branches[0] || null;
      app.innerHTML = [
        "<main>",
        "<section><h2>Branches</h2><div id='branches'></div></section>",
        "<section><h2>Commits</h2><div id='commits'></div></section>",
        "<section><h2>Worktree Changes</h2><div id='changes'></div></section>",
        "</main>"
      ].join("");

      const branchesEl = document.getElementById("branches");
      const commitsEl = document.getElementById("commits");
      const changesEl = document.getElementById("changes");

      function paintBranches() {
        branchesEl.innerHTML = "";
        snapshot.branches.forEach((branch) => {
          const row = document.createElement("div");
          row.className = "row" + (selectedBranch && selectedBranch.name === branch.name ? " active" : "");
          const title = document.createElement("div");
          title.textContent = branch.name + (branch.current ? " · current" : "");
          row.appendChild(title);
          const meta = document.createElement("div");
          meta.className = "muted";
          meta.textContent = branch.head.slice(0, 8);
          if (branch.worktreePath) {
            const badge = document.createElement("span");
            badge.className = "badge";
            badge.textContent = branch.dirtyCount > 0 ? "WT · " + branch.dirtyCount : "WT";
            meta.appendChild(badge);
          }
          row.appendChild(meta);
          row.addEventListener("click", () => {
            selectedBranch = branch;
            paintBranches();
            paintChanges();
          });
          branchesEl.appendChild(row);
        });
      }

      function paintCommits() {
        commitsEl.innerHTML = "";
        snapshot.commits.forEach((commit) => {
          const row = document.createElement("div");
          row.className = "commit";
          const title = document.createElement("div");
          title.textContent = commit.subject;
          row.appendChild(title);
          const meta = document.createElement("div");
          meta.className = "muted";
          meta.textContent = commit.hash.slice(0, 8) + " · " + commit.author + " · " + commit.date;
          if (commit.refs.length > 0) {
            const badge = document.createElement("span");
            badge.className = "badge";
            badge.textContent = commit.refs.join(", ");
            meta.appendChild(badge);
          }
          row.appendChild(meta);
          commitsEl.appendChild(row);
        });
      }

      function paintChanges() {
        changesEl.innerHTML = "";
        if (!selectedBranch) {
          changesEl.innerHTML = "<div class='empty'>No local branches.</div>";
          return;
        }
        const worktree = snapshot.worktrees.find((item) => item.path === selectedBranch.worktreePath);
        if (!worktree) {
          changesEl.innerHTML = "<div class='empty'>This branch has no worktree.</div>";
          return;
        }

        const summary = document.createElement("div");
        summary.className = "muted";
        summary.style.padding = "8px 12px";
        summary.textContent = worktree.path;
        changesEl.appendChild(summary);

        const actions = document.createElement("div");
        actions.className = "actions";
        const openBtn = document.createElement("button");
        openBtn.className = "secondary";
        openBtn.textContent = "Open Worktree";
        openBtn.addEventListener("click", () => {
          vscode.postMessage({ type: "openWorktree", path: worktree.path });
        });
        actions.appendChild(openBtn);
        changesEl.appendChild(actions);

        if (worktree.changes.length === 0) {
          const empty = document.createElement("div");
          empty.className = "empty";
          empty.textContent = "No uncommitted changes.";
          changesEl.appendChild(empty);
          return;
        }

        worktree.changes.forEach((change) => {
          const row = document.createElement("div");
          row.className = "change";
          const title = document.createElement("div");
          title.textContent = change.path;
          row.appendChild(title);
          const meta = document.createElement("div");
          meta.className = "muted";
          meta.textContent = change.kind + " · " + change.status;
          row.appendChild(meta);
          row.addEventListener("click", () => {
            vscode.postMessage({
              type: "openChange",
              worktreePath: worktree.path,
              change
            });
          });
          changesEl.appendChild(row);
        });
      }

      paintBranches();
      paintCommits();
      paintChanges();
    }
  </script>
</body>
</html>`;
}
