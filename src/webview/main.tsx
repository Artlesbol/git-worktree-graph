import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { GraphEdge, GraphRow } from "../core/model/types";
import {
  CommitFile,
  HostMessage,
  PROTOCOL_VERSION,
  WebviewMessage,
} from "../protocol/messages";
import "./style.css";

interface VsCodeApi {
  postMessage(message: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;
const vscode = acquireVsCodeApi();
type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
const send = (m: DistributiveOmit<WebviewMessage, "v">) =>
  vscode.postMessage({ v: PROTOCOL_VERSION, ...m } as WebviewMessage);

const ROW_H = 26;
const LANE_W = 14;
const PALETTE = ["#4fc1ff", "#c586c0", "#dcdcaa", "#4ec9b0", "#ce9178", "#9cdcfe", "#d7ba7d", "#b5cea8"];

type State = Extract<HostMessage, { type: "state" }>;

function App() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [files, setFiles] = useState<Record<string, CommitFile[]>>({});
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(600);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onMessage = (e: MessageEvent<HostMessage>) => {
      const m = e.data;
      if (m.v !== PROTOCOL_VERSION) {
        return;
      }
      if (m.type === "state") {
        setError(null);
        setState(m);
        if (m.focusHash) {
          const idx = m.rows.findIndex((r) => r.commit.hash === m.focusHash);
          if (idx >= 0) {
            setSelected(m.focusHash);
            requestAnimationFrame(() => listRef.current?.scrollTo({ top: idx * ROW_H - 80 }));
          }
        }
      } else if (m.type === "commitFiles") {
        setFiles((f) => ({ ...f, [m.hash]: m.files }));
      } else if (m.type === "error") {
        setError(m.message);
      }
    };
    window.addEventListener("message", onMessage);
    send({ type: "ready" });
    const onResize = () => setHeight(listRef.current?.clientHeight ?? 600);
    onResize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  useEffect(() => {
    setHeight(listRef.current?.clientHeight ?? 600);
  }, [state]);

  const wtByPath = useMemo(
    () => new Map((state?.worktrees ?? []).map((w) => [w.path, w])),
    [state],
  );

  const select = (hash: string) => {
    setSelected(hash);
    if (!files[hash]) {
      send({ type: "commitFiles", hash });
    }
  };

  const repositories = state?.repositories ?? [];
  const repositoryRoot = state?.repositoryRoot;
  const rows = state?.rows ?? [];
  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - 10);
  const last = Math.min(rows.length, Math.ceil((scrollTop + height) / ROW_H) + 10);
  const graphW = Math.max(1, state?.laneCount ?? 1) * LANE_W + 8;
  const selRow = rows.find((r) => r.commit.hash === selected);

  return (
    <div class="app">
      <header class="graph-toolbar">
        <div class="toolbar-heading">
          <strong>Worktree Graph</strong>
          {repositories.length > 1 && (
            <div class="repository-picker" title={repositoryRoot}>
              <select
                class="toolbar-control"
                aria-label="Repository"
                value={repositoryRoot}
                onChange={(e) => {
                  setSelected(null);
                  setFiles({});
                  send({ type: "selectRepository", path: e.currentTarget.value });
                }}
              >
                {repositories.map((repo) => (
                  <option key={repo.root} value={repo.root} title={repo.root}>
                    {repositories.some((other) => other !== repo && other.name === repo.name)
                      ? `${repo.name} — ${repo.root}`
                      : repo.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        <div class="toolbar-worktrees" role="group" aria-label="Worktrees">
          {(state?.worktrees ?? []).map((w) => (
            <button
              key={w.path}
              class={`toolbar-control wt ${w.dirty ? "dirty" : ""} ${w.prunable ? "stale" : ""}`}
              title={`${w.path}${w.branch ? `\n${w.branch}` : ""}\nClick to reveal · Ctrl/Cmd+click to open in a new window`}
              onClick={(e) =>
                e.ctrlKey || e.metaKey
                  ? send({ type: "openWorktreeWindow", path: w.path })
                  : send({ type: "revealWorktree", path: w.path })
              }
            >
              <span class="wt-icon" aria-hidden="true">⎇</span>
              <span class="wt-label">
                {w.name}{w.branch && <span class="wt-branch"> · {w.branch}</span>}
              </span>
              {w.dirty > 0 && <span class="wt-count" aria-label={`${w.dirty} changed files`}>{w.dirty}</span>}
              {w.hasAgents && <span title="Has AGENTS.md">📘</span>}
              {w.locked && <span title="Locked worktree">🔒</span>}
            </button>
          ))}
        </div>
        <button class="toolbar-control toolbar-refresh" onClick={() => send({ type: "refresh" })}>
          Refresh
        </button>
      </header>
      {error && <div class="error">{error}</div>}
      <div
        class="list"
        ref={listRef}
        onScroll={(e) => setScrollTop((e.currentTarget as HTMLDivElement).scrollTop)}
      >
        <div style={{ height: `${rows.length * ROW_H + (state?.hasMore ? 40 : 0)}px`, position: "relative" }}>
          {rows.slice(first, last).map((row, i) => {
            const idx = first + i;
            return (
              <div
                key={row.commit.hash}
                class={`row ${selected === row.commit.hash ? "sel" : ""}`}
                style={{ top: `${idx * ROW_H}px`, height: `${ROW_H}px` }}
                onClick={() => select(row.commit.hash)}
              >
                <GraphCell row={row} width={graphW} />
                <div class="info">
                  {row.worktreeHeads.map((p) => {
                    const w = wtByPath.get(p);
                    return (
                      <span key={p} class="badge wtb" title={`worktree HEAD: ${p}`}>
                        ⎇ {w?.name ?? p}
                        {w?.dirty ? ` ·${w.dirty}` : ""}
                      </span>
                    );
                  })}
                  {row.commit.refs.map((r) => {
                    const wtPath = r.kind === "branch" ? state?.branchWorktrees[r.name] : undefined;
                    return (
                      <span key={r.kind + r.name} class={`badge ${r.kind} ${wtPath ? "haswt" : ""}`}>
                        {r.name}
                        {wtPath ? " ⎇" : ""}
                      </span>
                    );
                  })}
                  <span class="subject">{row.commit.subject}</span>
                </div>
                <span class="meta">{row.commit.author}</span>
                <span class="meta">{row.commit.date.slice(0, 10)}</span>
                <span class="meta mono">{row.commit.hash.slice(0, 7)}</span>
              </div>
            );
          })}
          {state?.hasMore && (
            <button class="more" style={{ top: `${rows.length * ROW_H}px` }} onClick={() => send({ type: "loadMore" })}>
              Load more commits
            </button>
          )}
        </div>
      </div>
      {selRow && (
        <footer>
          <div class="detail-title">
            <span class="mono">{selRow.commit.hash.slice(0, 10)}</span> {selRow.commit.subject}
          </div>
          <div class="files">
            {(files[selRow.commit.hash] ?? []).map((f) => (
              <div
                key={f.path}
                class="file"
                onClick={() => send({ type: "openCommitFile", hash: selRow.commit.hash, file: f })}
              >
                <span class={`st st-${f.status}`}>{f.status}</span> {f.origPath ? `${f.origPath} → ` : ""}
                {f.path}
              </div>
            ))}
            {!files[selRow.commit.hash] && <div class="muted">Loading…</div>}
          </div>
        </footer>
      )}
    </div>
  );
}

function GraphCell({ row, width }: { row: GraphRow; width: number }) {
  const x = (lane: number) => lane * LANE_W + LANE_W / 2 + 2;
  const mid = ROW_H / 2;
  const line = (e: GraphEdge, i: number) => {
    const color = PALETTE[e.color % PALETTE.length];
    const [x1, y1, x2, y2] =
      e.kind === "pass"
        ? [x(e.from), 0, x(e.to), ROW_H]
        : e.kind === "in"
          ? [x(e.from), 0, x(e.to), mid]
          : [x(e.from), mid, x(e.to), ROW_H];
    return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} stroke-width="2" />;
  };
  return (
    <svg class="graph" width={width} height={ROW_H}>
      {row.edges.map(line)}
      <circle
        cx={x(row.lane)}
        cy={mid}
        r={row.worktreeHeads.length ? 6 : 4}
        fill={PALETTE[row.color % PALETTE.length]}
        stroke={row.worktreeHeads.length ? "#fff" : "none"}
        stroke-width="2"
      />
    </svg>
  );
}

render(<App />, document.getElementById("app")!);
