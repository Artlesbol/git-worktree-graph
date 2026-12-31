import * as path from "node:path";
import { GitRunner, RepoStore } from "./core";

const HELP = `gwg - git worktree graph CLI

Usage:
  gwg worktrees [path]   List all worktrees (incl. gitignored/.worktree/ ones) as JSON
  gwg branches  [path]   List branches with their worktree
  gwg agents    [path]   List AGENTS.md files per worktree with state
`;

async function main(): Promise<void> {
  const [cmd, target] = process.argv.slice(2);
  if (!cmd || !["worktrees", "branches", "agents"].includes(cmd)) {
    process.stdout.write(HELP);
    process.exit(cmd ? 1 : 0);
  }
  const store = new RepoStore(new GitRunner(), path.resolve(target ?? process.cwd()));
  const repo = await store.refresh();
  if (!repo) {
    process.stderr.write("not a git repository\n");
    process.exit(2);
  }
  let out: unknown;
  if (cmd === "worktrees") {
    out = repo.worktrees.map(({ agents: _a, status, ...w }) => ({
      ...w,
      dirty: status?.dirtyCount ?? null,
      ahead: status?.ahead ?? null,
      behind: status?.behind ?? null,
    }));
  } else if (cmd === "branches") {
    out = repo.branches;
  } else {
    out = repo.worktrees.map((w) => ({ worktree: w.path, branch: w.branch, agents: w.agents }));
  }
  process.stdout.write(JSON.stringify(out, null, 2) + "\n");
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : e}\n`);
  process.exit(1);
});
