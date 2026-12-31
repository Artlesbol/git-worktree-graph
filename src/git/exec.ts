import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  constructor(
    message: string,
    readonly args: string[],
    readonly cwd: string,
    readonly stderr: string,
  ) {
    super(message);
    this.name = "GitError";
  }
}

export async function git(
  cwd: string,
  args: string[],
  options?: { allowFailure?: boolean },
): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    const err = error as { stderr?: string; message?: string };
    const stderr = err.stderr ?? err.message ?? String(error);
    if (options?.allowFailure) {
      return "";
    }
    throw new GitError(`git ${args.join(" ")} failed`, args, cwd, stderr);
  }
}

export async function gitBuffer(cwd: string, args: string[]): Promise<Buffer> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      encoding: "buffer",
      maxBuffer: 20 * 1024 * 1024,
    });
    return stdout as Buffer;
  } catch (error) {
    const err = error as { stderr?: Buffer | string; message?: string };
    const stderr =
      typeof err.stderr === "string"
        ? err.stderr
        : err.stderr?.toString("utf8") ?? err.message ?? String(error);
    throw new GitError(`git ${args.join(" ")} failed`, args, cwd, stderr);
  }
}
