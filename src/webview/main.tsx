import { render } from "preact";
import { memo } from "preact/compat";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { FileChange, GraphEdge, GraphRow } from "../core/model/types";
import {
  COMMIT_FILE_PAGE_SIZE,
  CommitFile,
  GraphFocus,
  HostMessage,
  PROTOCOL_VERSION,
  WebviewMessage,
  WorktreeChangePage,
  WorktreeSummary,
} from "../protocol/messages";
import { BranchPicker } from "./branchPicker";
import { rowLayout } from "./rowLayout";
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

type Selection = { hash: string; worktreePath?: string };
type CommitFilePage = { files: CommitFile[]; offset: number; total: number };

const AREA: Record<FileChange["area"], string> = {
  staged: "Staged",
  unstaged: "Unstaged",
  untracked: "Untracked",
  conflict: "Conflict",
};

function App() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [focus, setFocus] = useState<GraphFocus | null>(null);
  const [files, setFiles] = useState<Record<string, CommitFilePage>>({});
  const [changes, setChanges] = useState<Record<string, WorktreeChangePage>>({});
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(600);
  const [detailHeight, setDetailHeight] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const latestState = useRef<State | null>(null);
  const worktreeRequested = useRef<{ path: string; snapshot: State | null } | undefined>(undefined);

  const repositoryRoot = state?.repositoryRoot;
  const repositories = state?.repositories ?? [];
  const rows = state?.rows ?? [];
  const wtByPath = useMemo(
    () => new Map((state?.worktrees ?? []).map((w) => [w.path, w])),
    [state],
  );
  const selectedWorktree = selection?.worktreePath ? wtByPath.get(selection.worktreePath) : undefined;
  const selectedHash = selectedWorktree?.head ?? selection?.hash;
  const expandedIndex = useMemo(() => rows.findIndex((row) => row.commit.hash === selectedHash), [rows, selectedHash]);
  const selectedRow = rows[expandedIndex];
  const layout = rowLayout(ROW_H, expandedIndex, detailHeight);
  const first = Math.max(0, layout.indexAt(scrollTop) - 10);
  const last = Math.min(rows.length, layout.indexAt(scrollTop + height) + 11);
  const graphW = Math.max(52, (state?.laneCount ?? 1) * LANE_W + 8);

  useEffect(() => {
    const applyFocus = (requested: GraphFocus, details?: WorktreeChangePage) => {
      if (details) {
        worktreeRequested.current = { path: details.path, snapshot: latestState.current };
        setChanges((current) => ({ ...current, [details.path]: details }));
      }
      setSelection({ hash: requested.hash, worktreePath: requested.worktreePath });
      setFocus(requested);
    };
    const onMessage = (e: MessageEvent<HostMessage>) => {
      const m = e.data;
      if (m?.v !== PROTOCOL_VERSION) return;
      if (m.type === "state") {
        setError(null);
        if (latestState.current?.repositoryRoot !== m.repositoryRoot) {
          setSelection(null);
          setFocus(null);
          listRef.current?.scrollTo({ top: 0 });
          setScrollTop(0);
        }
        latestState.current = m;
        setState(m);
        const requested = m.focus ?? (m.focusHash ? { hash: m.focusHash, label: m.focusHash } : undefined);
        if (requested) applyFocus(requested, m.focusedChanges);
      } else if (m.type === "focus") {
        if (latestState.current?.repositoryRoot === m.repositoryRoot) applyFocus(m.focus, m.focusedChanges);
      } else if (m.type === "commitFiles") {
        const key = commitKey(m.repositoryRoot ?? latestState.current?.repositoryRoot, m.hash);
        const page = { files: m.files, offset: m.offset ?? 0, total: m.total ?? m.files.length };
        setFiles((current) => ({ ...current, [key]: page }));
      } else if (m.type === "worktreeChanges") {
        setChanges((current) => ({ ...current, [m.path]: m }));
      } else if (m.type === "error") {
        setError(m.message);
      }
    };
    window.addEventListener("message", onMessage);
    send({ type: "ready" });
    const list = listRef.current!;
    const observer = new ResizeObserver(() => setHeight(list.clientHeight));
    observer.observe(list);
    return () => {
      observer.disconnect();
      window.removeEventListener("message", onMessage);
    };
  }, []);

  useLayoutEffect(() => {
    const detail = detailRef.current;
    if (!detail) {
      setDetailHeight(0);
      return;
    }
    const measure = () => setDetailHeight(detail.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(detail);
    return () => observer.disconnect();
  }, [selectedRow?.commit.hash]);

  useLayoutEffect(() => {
    if (!focus || expandedIndex < 0) return;
    const top = Math.max(0, expandedIndex * ROW_H - 52);
    listRef.current?.scrollTo({ top });
    setScrollTop(listRef.current?.scrollTop ?? top);
  }, [focus, expandedIndex]);

  const commitFiles = selectedHash ? files[commitKey(repositoryRoot, selectedHash)] : undefined;
  useEffect(() => {
    if (selectedHash && expandedIndex >= 0 && !selectedWorktree && !commitFiles) {
      send({ type: "commitFiles", hash: selectedHash });
    }
  }, [selectedHash, expandedIndex, selectedWorktree, commitFiles, repositoryRoot]);

  useEffect(() => {
    if (!selectedWorktree?.dirty) return;
    const path = selectedWorktree.path;
    if (worktreeRequested.current?.path === path && worktreeRequested.current.snapshot === state) return;
    worktreeRequested.current = { path, snapshot: state };
    send({ type: "worktreeChanges", path });
  }, [state, selectedWorktree?.path]);

  const selectCommit = (row: GraphRow, index: number) => {
    const hash = row.commit.hash;
    if (selectedHash === hash) {
      setSelection(null);
      setFocus(null);
      return;
    }
    const list = listRef.current;
    if (list && expandedIndex >= 0 && expandedIndex < index) {
      const top = Math.max(0, list.scrollTop - detailHeight);
      list.scrollTop = top;
      setScrollTop(top);
    }
    setFocus(null);
    setSelection({ hash });
  };

  const focusWorktree = (worktreePath: string) => send({ type: "focusWorktree", path: worktreePath });

  return (
    <div class="app">
      <header class="graph-toolbar">
        {repositories.length > 1 && (
          <div class="repository-picker" title={repositoryRoot}>
            <select class="toolbar-control" aria-label="Repository" value={repositoryRoot}
              onChange={(e) => send({ type: "selectRepository", path: e.currentTarget.value })}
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
        {Boolean(state?.branches?.length) && (
          <BranchPicker key={repositoryRoot} branches={state?.branches ?? []}
            onSelect={(branch) => send({ type: "focusBranch", name: branch.name, kind: branch.kind })}
          />
        )}
        <div class="toolbar-actions">
          <button type="button" class="toolbar-control" disabled={!state?.branches?.length}
            onClick={() => send({ type: "mergeBranch" })}
          >
            Merge…
          </button>
          <button type="button" class="toolbar-control" onClick={() => send({ type: "refresh" })}>Refresh</button>
        </div>
      </header>
      {error && <div class="error" role="alert">{error}</div>}
      {state?.historyLabel && (
        <div class="history-scope">
          History from <strong>{state.historyLabel}</strong>
          <button type="button" class="text-action" onClick={() => send({ type: "showAllBranches" })}>Show all branches</button>
        </div>
      )}
      {selectedWorktree && focus?.worktreePath && expandedIndex < 0 && !state?.hasMore && (
        <div class="history-scope">No commit available for {selectedWorktree.name}.</div>
      )}
      <div class="list" ref={listRef} style={{ "--graph-width": `${graphW}px` }}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        <div class="graph-grid graph-columns">
          <span class="graph-column-label">Graph</span>
          <span class="message-column-label">Commit message</span>
          <span class="column-meta column-author">Author</span>
          <span class="column-meta column-date">Date</span>
          <span class="column-meta">Commit</span>
        </div>
        <div style={{ height: `${layout.top(rows.length) + (state?.hasMore ? 40 : 0)}px`, position: "relative" }}>
          {rows.slice(first, last).map((row, i) => {
            const idx = first + i;
            const expanded = idx === expandedIndex;
            const decoratedWorktrees = new Set(row.commit.refs
              .filter((ref) => ref.kind === "branch")
              .map((ref) => branchWorktreePath(state, ref.name)));
            const renderWorktreeBadge = (wt: WorktreeSummary, branch?: string) => (
              <button
                type="button"
                key={wt.path}
                class={`badge wt-badge ${wt.dirty ? "wt-dirty" : ""}`}
                aria-pressed={selectedWorktree?.path === wt.path}
                aria-label={`${branch ?? wt.name}, worktree, ${worktreeStatus(wt)}`}
                title={`${wt.path} · ${worktreeStatus(wt)}`}
                onClick={(e) => { e.stopPropagation(); focusWorktree(wt.path); }}
              >
                <span aria-hidden="true">⎇ </span>{branch ?? wt.name}
                <span class="wt-badge-state">{wt.dirty ? changedFiles(wt.dirty) : "Worktree"}</span>
              </button>
            );
            return (
              <div key={row.commit.hash} class={`graph-grid row ${expanded ? "sel" : ""} ${expanded && selectedWorktree ? "wt-active" : ""}`}
                style={{ top: `${layout.top(idx)}px`, height: `${ROW_H}px` }} onClick={() => selectCommit(row, idx)}
              >
                <GraphCell row={row} width={graphW} />
                <button type="button" class="expand-toggle"
                  aria-expanded={expanded} aria-controls={expanded ? "graph-detail" : undefined}
                  aria-label={`${expanded ? "Collapse" : "Expand"} details for ${row.commit.subject}`}
                  onClick={(e) => { e.stopPropagation(); selectCommit(row, idx); }}
                >
                  <span class="commit-chevron" aria-hidden="true" />
                </button>
                <div class="info">
                  {row.worktreeHeads.flatMap((wtPath) => {
                    const wt = wtByPath.get(wtPath);
                    return wt && !decoratedWorktrees.has(wtPath) ? [renderWorktreeBadge(wt)] : [];
                  })}
                  {row.commit.refs.map((ref) => {
                    const wtPath = ref.kind === "branch" ? branchWorktreePath(state, ref.name) : undefined;
                    const wt = wtPath ? wtByPath.get(wtPath) : undefined;
                    return wt ? renderWorktreeBadge(wt, ref.name) : (
                      <span key={ref.kind + ref.name} class={`badge ${ref.kind}`}>{ref.name}</span>
                    );
                  })}
                  <span class="subject" title={row.commit.subject}>{row.commit.subject}</span>
                </div>
                <span class="column-meta meta column-author" title={row.commit.author}>{row.commit.author}</span>
                <span class="column-meta meta column-date">{row.commit.date.slice(0, 10)}</span>
                <span class="column-meta meta mono" title={row.commit.hash}>{row.commit.hash.slice(0, 7)}</span>
              </div>
            );
          })}
          {selectedRow && (
            <div class="graph-grid detail-row" ref={detailRef} style={{ top: `${layout.insertAt}px` }}>
              <LaneContinuation row={selectedRow} width={graphW} />
              <section id="graph-detail" class="detail-card" aria-label={selectedWorktree ? "Worktree details" : "Commit details"}>
                {selectedWorktree ? (
                  <WorktreeCard worktree={selectedWorktree} details={changes[selectedWorktree.path]}
                    onCommit={() => { setFocus(null); setSelection({ hash: selectedRow.commit.hash }); }}
                  />
                ) : (
                  <CommitCard row={selectedRow} page={commitFiles} />
                )}
              </section>
            </div>
          )}
          {state?.hasMore && (
            <button class="more" style={{ top: `${layout.top(rows.length)}px` }} onClick={() => send({ type: "loadMore" })}>
              Load more commits
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function commitKey(root: string | undefined, hash: string): string {
  return `${root ?? ""}:${hash}`;
}

function branchWorktreePath(state: State | null, branch: string): string | undefined {
  const paths = state?.branchWorktrees;
  return paths && Object.hasOwn(paths, branch) ? paths[branch] : undefined;
}

function changedFiles(count: number): string {
  return `${count} change${count === 1 ? "" : "s"}`;
}

function worktreeStatus(wt: WorktreeSummary): string {
  if (wt.merging) return wt.conflicts ? "Merge conflicts" : "Merge in progress";
  return wt.prunable ? "Stale worktree" : wt.dirty ? changedFiles(wt.dirty) : "Clean";
}

function CommitCard({ row: { commit }, page }: { row: GraphRow; page?: CommitFilePage }) {
  const requestPage = (offset: number) => send({ type: "commitFiles", hash: commit.hash, offset });
  return (
    <>
      <div class="detail-header">
        <strong>{commit.subject}</strong>
        <span class="detail-meta"><code>{commit.hash.slice(0, 10)}</code> · {commit.author} · {commit.date.slice(0, 10)}</span>
      </div>
      <div class="detail-files">
        {page?.files.map((file) => (
          <button type="button" key={file.path} class="file"
            onClick={() => send({ type: "openCommitFile", hash: commit.hash, file })}
          >
            <span class={`st st-${file.status}`}>{file.status}</span>
            <span class="file-path" title={file.path}>{file.origPath ? `${file.origPath} → ` : ""}{file.path}</span>
          </button>
        ))}
        {!page && <div class="muted">Loading changed files…</div>}
        {page?.total === 0 && <div class="muted">No changed files in this commit.</div>}
      </div>
      {page && page.total > COMMIT_FILE_PAGE_SIZE && (
        <div class="detail-pagination">
          <span aria-live="polite">{page.offset + 1}–{page.offset + page.files.length} of {page.total} files</span>
          <button type="button" class="text-action" disabled={page.offset === 0}
            onClick={() => requestPage(Math.max(0, page.offset - COMMIT_FILE_PAGE_SIZE))}
          >Previous</button>
          <button type="button" class="text-action" disabled={page.offset + page.files.length >= page.total}
            onClick={() => requestPage(page.offset + COMMIT_FILE_PAGE_SIZE)}
          >Next</button>
        </div>
      )}
    </>
  );
}

function WorktreeCard({ worktree: wt, details, onCommit }: {
  worktree: WorktreeSummary;
  details?: WorktreeChangePage;
  onCommit: () => void;
}) {
  return (
    <>
      <div class="detail-header">
        <div class="detail-heading">
          <strong>{wt.name}</strong>
          <span class={`detail-status ${wt.dirty ? "detail-dirty" : ""}`}>{worktreeStatus(wt)}</span>
          <button type="button" class="text-action" onClick={onCommit}>Commit details</button>
          {wt.merging ? (
            <>
              <button type="button" class="text-action" disabled={wt.conflicts}
                title={wt.conflicts ? "Resolve and stage all conflicts first" : undefined}
                onClick={() => send({ type: "finishMerge", path: wt.path })}
              >Finish merge</button>
              <button type="button" class="text-action"
                onClick={() => send({ type: "abortMerge", path: wt.path })}
              >Abort merge…</button>
            </>
          ) : wt.branch && !wt.prunable && (
            <button type="button" class="text-action"
              onClick={() => send({ type: "mergeIntoWorktree", path: wt.path })}
            >Merge into this worktree…</button>
          )}
        </div>
        <span class="detail-meta" title={wt.path}>
          {wt.branch ?? "Detached HEAD"}{wt.ahead ? ` · ↑${wt.ahead}` : ""}{wt.behind ? ` · ↓${wt.behind}` : ""}{wt.locked ? " · Locked" : ""} · {wt.path}
        </span>
      </div>
      {wt.dirty > 0 && (
        <div class="detail-files">
          {details?.changes.map((change) => (
            <button type="button" class="file" key={`${change.area}:${change.path}`}
              onClick={() => send({ type: "openWorktreeChange", path: wt.path, changePath: change.path, area: change.area })}
            >
              <span class={`st st-${change.code}`}>{change.code}</span>
              <span class="file-path" title={change.path}>{change.origPath ? `${change.origPath} → ` : ""}{change.path}</span>
              <span class="file-area">{AREA[change.area]}</span>
            </button>
          ))}
          {!details && <div class="muted">Loading working tree changes…</div>}
          {details && details.total > details.changes.length && (
            <button type="button" class="text-action file" onClick={() => send({ type: "revealWorktree", path: wt.path })}>
              View all changes in the sidebar
            </button>
          )}
        </div>
      )}
    </>
  );
}

const laneX = (lane: number) => lane * LANE_W + LANE_W / 2 + 2;

function LaneContinuation({ row, width }: { row: GraphRow; width: number }) {
  const outgoing = new Map<number, number>();
  for (const edge of row.edges) {
    if (edge.kind === "pass" || (edge.kind === "out" && !outgoing.has(edge.to))) {
      outgoing.set(edge.to, edge.color);
    }
  }
  return (
    <div class="detail-gutter" style={{ width: `${width}px` }} aria-hidden="true">
      <svg width={width} height="100%">
        {[...outgoing].map(([lane, color]) => (
          <line key={lane} x1={laneX(lane)} x2={laneX(lane)} y1="0" y2="100%"
            stroke={PALETTE[color % PALETTE.length]} stroke-width="2" />
        ))}
      </svg>
    </div>
  );
}

const GraphCell = memo(function GraphCell({ row, width }: { row: GraphRow; width: number }) {
  const x = laneX;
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
});

render(<App />, document.getElementById("app")!);
