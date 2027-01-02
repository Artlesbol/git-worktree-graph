import { spawn } from "node:child_process";

export class GitError extends Error {
  constructor(
    message: string,
    readonly args: readonly string[],
    readonly cwd: string,
    readonly stderr: string,
    readonly code: number | null,
  ) {
    super(`${message}: ${stderr.trim() || "(no stderr)"}`);
    this.name = "GitError";
  }
}

export interface GitResult {
  stdout: Buffer;
  stderr: string;
  code: number;
  outputTruncated?: boolean;
}

export interface RunOptions {
  input?: string | Buffer;
  /** Return the result instead of throwing on non-zero exit. */
  allowFailure?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxStdoutBytes?: number;
}

export interface GitRunnerOptions {
  signal?: AbortSignal;
  gitPath?: string;
  /** Max concurrent git processes. */
  concurrency?: number;
  timeoutMs?: number;
}

/** Runs git with a concurrency cap, timeouts and cancellation. No vscode dependency. */
export class GitRunner {
  private readonly gitPath: string;
  private readonly concurrency: number;
  private readonly timeoutMs: number;
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly options: GitRunnerOptions = {}) {
    this.gitPath = options.gitPath ?? "git";
    this.concurrency = Math.max(1, options.concurrency ?? 4);
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  async run(cwd: string, args: readonly string[], options: RunOptions = {}): Promise<GitResult> {
    await this.acquire();
    try {
      const lifetime = this.options.signal;
      const signal = lifetime && options.signal ? AbortSignal.any([lifetime, options.signal]) : lifetime ?? options.signal;
      signal?.throwIfAborted();
      return await this.spawnGit(cwd, args, { ...options, signal });
    } finally {
      this.release();
    }
  }

  async text(cwd: string, args: readonly string[], options: RunOptions = {}): Promise<string> {
    return (await this.run(cwd, args, options)).stdout.toString("utf8");
  }

  async buffer(cwd: string, args: readonly string[], options: RunOptions = {}): Promise<Buffer> {
    return (await this.run(cwd, args, options)).stdout;
  }

  private acquire(): Promise<void> {
    if (this.active < this.concurrency) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.queue.push(resolve));
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) {
      next();
    } else {
      this.active -= 1;
    }
  }

  private spawnGit(cwd: string, args: readonly string[], options: RunOptions): Promise<GitResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.gitPath, [...args], {
        cwd,
        env: {
          ...process.env,
          GIT_OPTIONAL_LOCKS: "0",
          GIT_TERMINAL_PROMPT: "0",
          LC_ALL: "C",
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let settled = false;
      let outputTruncated = false;
      let remaining = options.maxStdoutBytes ?? Infinity;
      const finish = (fn: () => void) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          options.signal?.removeEventListener("abort", onAbort);
          fn();
        }
      };
      const fail = (message: string, code: number | null) =>
        finish(() =>
          reject(new GitError(message, args, cwd, Buffer.concat(err).toString("utf8"), code)),
        );
      const onAbort = () => {
        child.kill();
        fail("git aborted", null);
      };
      const timer = setTimeout(() => {
        child.kill();
        fail("git timed out", null);
      }, options.timeoutMs ?? this.timeoutMs);

      if (options.signal?.aborted) {
        onAbort();
        return;
      }
      options.signal?.addEventListener("abort", onAbort);

      child.stdout.on("data", (d: Buffer) => {
        if (outputTruncated) return;
        if (d.length > remaining) {
          out.push(d.subarray(0, remaining));
          outputTruncated = true;
          child.kill();
        } else {
          out.push(d);
          remaining -= d.length;
        }
      });
      child.stderr.on("data", (d: Buffer) => err.push(d));
      child.on("error", (e) => fail(`failed to spawn git (${e.message})`, null));
      child.on("close", (code) => {
        const result: GitResult = {
          stdout: Buffer.concat(out),
          stderr: Buffer.concat(err).toString("utf8"),
          code: code ?? -1,
          outputTruncated,
        };
        if (result.code !== 0 && !outputTruncated && !options.allowFailure) {
          fail(`git ${args.join(" ")} failed`, result.code);
        } else {
          finish(() => resolve(result));
        }
      });
      child.stdin.on("error", () => undefined);
      if (options.input !== undefined) {
        child.stdin.end(options.input);
      } else {
        child.stdin.end();
      }
    });
  }
}
