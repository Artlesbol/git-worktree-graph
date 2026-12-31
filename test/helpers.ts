import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
};

Object.assign(process.env, {
  GIT_AUTHOR_NAME: ENV.GIT_AUTHOR_NAME,
  GIT_AUTHOR_EMAIL: ENV.GIT_AUTHOR_EMAIL,
  GIT_COMMITTER_NAME: ENV.GIT_COMMITTER_NAME,
  GIT_COMMITTER_EMAIL: ENV.GIT_COMMITTER_EMAIL,
});

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" });
}

export function tmpDir(prefix = "gwg-"): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

export function write(root: string, rel: string, content = "x\n"): void {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

/** Create a repo with one commit on `main`. */
export function makeRepo(): string {
  const root = tmpDir();
  git(root, "init", "-q", "-b", "main");
  write(root, "README.md", "hello\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "init");
  return root;
}

export function cleanup(...dirs: string[]): void {
  for (const d of dirs) {
    fs.rmSync(d, { recursive: true, force: true });
  }
}
