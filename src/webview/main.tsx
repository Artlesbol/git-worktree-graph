import { render } from "preact";
import { memo } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CommitIdentity, CommitPeople, FileChange, GraphEdge, GraphRow } from "../core/model/types";
import {
  COMMIT_FILE_PAGE_SIZE,
  DEFAULT_BRANCH_PREFERENCES,
  ChangeTarget,
  ColumnWidths,
  CommitFile,
  GraphBranch,
  GraphFocus,
  HostMessage,
  PROTOCOL_VERSION,
  WebviewMessage,
  WorktreeChangePage,
  WorktreeSummary,
} from "../protocol/messages";
import { ByteLru, DEFAULT_CACHE_BUDGET_MIB, cacheBudgets } from "../protocol/memoryCache";
import { BranchPicker } from "./branchPicker";
import { BranchMenu, BranchMenuItem } from "./branchMenu";
import { FilePreviews } from "./filePreviews";
import { columnLayout } from "./columnLayout";
import { GraphColumns } from "./graphColumns";
import { rowLayout } from "./rowLayout";
import "./style.css";

import { host, readOnly } from "./bridge";

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
const send = (m: DistributiveOmit<WebviewMessage, "v">) =>
  host.postMessage({ v: PROTOCOL_VERSION, ...m } as WebviewMessage);

const ROW_H = 26;
const PALETTE = ["#4fc1ff", "#c586c0", "#dcdcaa", "#4ec9b0", "#ce9178", "#9cdcfe", "#d7ba7d", "#b5cea8"];

type State = Extract<HostMessage, { type: "state" }>;

type Selection = { hash: string; worktreePath?: string; commitWorktreePath?: string };
type CommitFilePage = { files: CommitFile[]; offset: number; total: number; message?: string; people?: CommitPeople };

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
  const [menu, setMenu] = useState<{ x: number; y: number; items: BranchMenuItem[] } | null>(null);
  const closeBranchMenu = useCallback(() => setMenu(null), []);
  const filePages = useRef(new ByteLru<CommitFilePage>(cacheBudgets(DEFAULT_CACHE_BUDGET_MIB).pages, 24));
  const [activePage, setActivePage] = useState<{ key: string; page: CommitFilePage } | null>(null);
  const [, updatePages] = useState(0);
  const prefetchAttempts = useRef(new Map<string, number>());
  const hoverTimer = useRef<number | undefined>(undefined);
  const [changes, setChanges] = useState<WorktreeChangePage | null>(null);
  const restore = useRef<number | undefined>(undefined);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(600);
  const [listWidth, setListWidth] = useState(window.innerWidth);
  const [widths, setWidths] = useState<ColumnWidths>({});
  const [detailHeight, setDetailHeight] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const latestState = useRef<State | null>(null);
  const worktreeRequested = useRef<{ path: string; snapshot: State | null } | undefined>(undefined);

  const repositoryRoot = state?.repositoryRoot;
  const repositories = state?.repositories ?? [];
  const rows = state?.rows ?? [];
  const branchPreferences = state?.branchPreferences ?? DEFAULT_BRANCH_PREFERENCES;
  const followed = useMemo(() => new Set(branchPreferences.followed), [branchPreferences.followed]);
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
  const grid = columnLayout(listWidth, state?.laneCount ?? 1, widths);

  useEffect(() => {
    const applyFocus = (requested: GraphFocus, details?: WorktreeChangePage) => {
      if (details) {
        worktreeRequested.current = { path: details.path, snapshot: latestState.current };
        setChanges(details);
      }
      if (!requested.worktreePath) filePages.current.get(commitKey(latestState.current?.repositoryRoot, requested.hash));
      setSelection({ hash: requested.hash, worktreePath: requested.worktreePath });
      setFocus(requested);
    };
    const onMessage = (e: MessageEvent<HostMessage>) => {
      const m = e.data;
      if (m?.v !== PROTOCOL_VERSION) return;
      if (m.type === "columnWidths") {
        setWidths(m.widths);
      } else if (m.type === "state") {
        setError(null);
        if (latestState.current?.repositoryRoot !== m.repositoryRoot) {
          const position = !latestState.current && m.position?.repositoryRoot === m.repositoryRoot ? m.position : undefined;
          setSelection(position?.selection ?? null);
          restore.current = position?.top;
          setFocus(null);
          setActivePage(null);
          listRef.current?.scrollTo({ top: 0 });
          setScrollTop(0);
        }
        if (m.cachePageBytes !== undefined) filePages.current.resize(m.cachePageBytes);
        latestState.current = m;
        setState(m);
        const requested = m.focus ?? (m.focusHash ? { hash: m.focusHash, label: m.focusHash } : undefined);
        if (requested) applyFocus(requested, m.focusedChanges);
      } else if (m.type === "branchPreferences") {
        if (latestState.current?.repositoryRoot === m.repositoryRoot) {
          setState((current) => current ? { ...current, branchPreferences: m.preferences } : current);
        }
      } else if (m.type === "focus") {
        if (latestState.current?.repositoryRoot === m.repositoryRoot) applyFocus(m.focus, m.focusedChanges);
      } else if (m.type === "commitFiles") {
        const key = commitKey(m.repositoryRoot ?? latestState.current?.repositoryRoot, m.hash);
        const page = { files: m.files, offset: m.offset ?? 0, total: m.total ?? m.files.length, message: m.message, people: m.people };
        if (!m.prefetched || !filePages.current.peek(key)) filePages.current.set(key, page);
        if (!m.prefetched) setActivePage({ key, page });
        updatePages((revision) => revision + 1);
      } else if (m.type === "worktreeChanges") {
        if (worktreeRequested.current?.path === m.path) setChanges(m);
      } else if (m.type === "error") {
        setError(m.message);
      }
    };
    window.addEventListener("message", onMessage);
    send({ type: "ready" });
    const list = listRef.current!;
    const measure = () => {
      setHeight(list.clientHeight);
      setListWidth(list.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => {
      observer.disconnect();
      clearTimeout(hoverTimer.current);
      window.removeEventListener("message", onMessage);
    };
  }, []);

  useLayoutEffect(() => {
    if (restore.current !== undefined && listRef.current) {
      listRef.current.scrollTop = restore.current;
      setScrollTop(listRef.current.scrollTop);
      restore.current = undefined;
    }
  }, [repositoryRoot]);

  useEffect(() => {
    if (!readOnly || !repositoryRoot) return;
    const timer = setTimeout(() => window.parent.postMessage({ repositoryRoot, top: scrollTop, selection }, "*"), 100);
    return () => clearTimeout(timer);
  }, [repositoryRoot, scrollTop, selection]);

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

  const selectedKey = selectedHash ? commitKey(repositoryRoot, selectedHash) : undefined;
  const commitFiles = selectedKey
    ? (activePage?.key === selectedKey ? activePage.page : filePages.current.peek(selectedKey))
    : undefined;

  const prefetch = (hash: string) => {
    const key = commitKey(repositoryRoot, hash);
    const now = Date.now();
    if (filePages.current.peek(key) || activePage?.key === key || now - (prefetchAttempts.current.get(key) ?? 0) < 4000) return;
    const attempts = prefetchAttempts.current;
    attempts.delete(key);
    attempts.set(key, now);
    const oldest = attempts.keys().next().value;
    if (attempts.size > 24 && oldest !== undefined) attempts.delete(oldest);
    send({ type: "prefetchCommit", hash });
  };

  useEffect(() => {
    if (!state?.rows.length || typeof window.requestIdleCallback !== "function") return;
    const id = window.requestIdleCallback(() => {
      if (expandedIndex < 0) {
        prefetch(state.rows[0].commit.hash);
      } else {
        for (const index of [expandedIndex + 1, expandedIndex - 1]) {
          const row = state.rows[index];
          if (row) prefetch(row.commit.hash);
        }
      }
    });
    return () => window.cancelIdleCallback(id);
  }, [state?.rows, expandedIndex, repositoryRoot]);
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
    filePages.current.get(commitKey(repositoryRoot, hash));
    setSelection({ hash });
  };

  const focusWorktree = (worktreePath: string) => send({ type: "focusWorktree", path: worktreePath });

  const copyCommitItem = (hash: string): BranchMenuItem => ({
    label: "Copy Commit ID",
    run: () => send({ type: "copyCommitId", hash }),
  });

  const showBranchMenu = (event: MouseEvent, branch: GraphBranch, hash?: string) => {
    event.preventDefault();
    event.stopPropagation();
    const targetPath = selectedWorktree?.branch && selectedWorktree.branch !== branch.name
      ? selectedWorktree.path : undefined;
    if (readOnly) return;
    const items: BranchMenuItem[] = [{
      label: "Copy Branch Name",
      run: () => send({ type: "copyBranchName", name: branch.name, kind: branch.kind }),
    }];
    if (hash) items.push(copyCommitItem(hash));
    if (branch.worktreePath) {
      const worktreePath = branch.worktreePath;
      items.push({
        label: "Merge From…",
        run: () => send({ type: "mergeIntoWorktree", path: worktreePath }),
      });
    }
    items.push({
      label: targetPath ? `Merge To ${selectedWorktree?.branch}…` : "Merge To…",
      run: () => send({ type: "mergeTo", name: branch.name, kind: branch.kind, targetPath }),
    });
    if (targetPath) items.push({
      label: "Merge To Another Worktree…",
      run: () => send({ type: "mergeTo", name: branch.name, kind: branch.kind }),
    });
    setMenu({ x: event.clientX, y: event.clientY, items });
  };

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
        {state?.branches && (
          <div class="branch-controls">
            <BranchPicker key={repositoryRoot} branches={state.branches} followed={followed}
              onSelect={(branch) => send({ type: "focusBranch", name: branch.name, kind: branch.kind })}
              onFollow={(branch) => send({ type: "toggleFollowBranch", name: branch.name, kind: branch.kind })}
              onContext={showBranchMenu}
            />
            <button type="button" class="toolbar-control branch-filter" aria-pressed={branchPreferences.followedOnly}
              disabled={!followed.size} title="Show only histories of followed branches"
              onClick={() => send({ type: "setFollowedOnly", enabled: !branchPreferences.followedOnly })}
            >Followed{followed.size ? ` (${followed.size})` : ""}</button>
            <button type="button" class="toolbar-control branch-filter" aria-pressed={branchPreferences.showRemote}
              title="Show remote-tracking branches in the graph and branch search"
              onClick={() => send({ type: "setShowRemote", enabled: !branchPreferences.showRemote })}
            >Remote</button>
          </div>
        )}
        <div class="toolbar-actions">
          <button type="button" class="toolbar-control" onClick={() => send({ type: "refresh" })}>Refresh</button>
        </div>
      </header>
      {error && <div class="error" role="alert">{error}</div>}
      {state?.historyLabel && (
        <div class="history-scope">
          History from <strong>{state.historyLabel}</strong>
          <button type="button" class="text-action" onClick={() => send({ type: "showAllBranches" })}>
            {branchPreferences.followedOnly ? "Back to followed branches" : "Show all branches"}
          </button>
        </div>
      )}
      {selectedWorktree && focus?.worktreePath && expandedIndex < 0 && !state?.hasMore && (
        <div class="history-scope">No commit available for {selectedWorktree.name}.</div>
      )}
      <div class={`list${grid.sizes.author ? "" : " hide-author"}${grid.sizes.date ? "" : " hide-date"}`}
        ref={listRef} style={{ "--tracks": grid.tracks, "--table-width": `${grid.tableWidth}px` }}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        <GraphColumns grid={grid} onResize={(next, save) => {
          setWidths(next);
          if (save) send({ type: "setColumnWidths", widths: next });
        }} />
        {state && !branchPreferences.followedOnly && !rows.length && (
          <div class="muted branch-empty">No commits to show. Check the repository and branch filters.</div>
        )}
        {branchPreferences.followedOnly && rows.length === 0 && (
          <div class="muted branch-empty">No followed branches are visible with the current filters.</div>
        )}
        <div class="graph-rows" style={{ height: `${layout.top(rows.length) + (state?.hasMore ? 40 : 0)}px` }}>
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
                onContextMenu={wt.branch ? (e) => showBranchMenu(e, { name: wt.branch!, kind: "local", worktreePath: wt.path }, row.commit.hash) : undefined}
              >
                <span aria-hidden="true">⎇ </span>{branch ?? wt.name}
                <span class="wt-badge-state">{wt.dirty ? changedFiles(wt.dirty) : "Worktree"}</span>
              </button>
            );
            return (
              <div key={row.commit.hash} class={`graph-grid row ${expanded ? "sel" : ""}`}
                style={{ top: `${layout.top(idx)}px`, height: `${ROW_H}px`, "--ref-color": PALETTE[row.color % PALETTE.length] }}
                onPointerEnter={() => {
                  clearTimeout(hoverTimer.current);
                  hoverTimer.current = window.setTimeout(() => prefetch(row.commit.hash), 100);
                }}
                onPointerLeave={() => clearTimeout(hoverTimer.current)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  if (readOnly) return;
                  setMenu({ x: event.clientX, y: event.clientY, items: [copyCommitItem(row.commit.hash)] });
                }}
                onClick={() => selectCommit(row, idx)}
              >
                <GraphCell row={row} width={grid.sizes.graph} step={grid.step} />
                <div class="info">
                  {row.worktreeHeads.flatMap((wtPath) => {
                    const wt = wtByPath.get(wtPath);
                    return wt && !decoratedWorktrees.has(wtPath) ? [renderWorktreeBadge(wt)] : [];
                  })}
                  {row.commit.refs.map((ref) => {
                    const wtPath = ref.kind === "branch" ? branchWorktreePath(state, ref.name) : undefined;
                    const wt = wtPath ? wtByPath.get(wtPath) : undefined;
                    return wt ? renderWorktreeBadge(wt, ref.name) : (
                      <span key={ref.kind + ref.name} class={`badge ${ref.kind}`}
                        onContextMenu={ref.kind === "branch" || ref.kind === "remote"
                          ? (e) => showBranchMenu(e, {
                            name: ref.name, kind: ref.kind === "remote" ? "remote" : "local", worktreePath: null,
                          }, row.commit.hash) : undefined}
                      >{ref.name}</span>
                    );
                  })}
                  <button type="button" class="subject" title={row.commit.subject}
                    aria-expanded={expanded} aria-controls={expanded ? "graph-detail" : undefined}
                    onFocus={() => prefetch(row.commit.hash)}
                  >{row.commit.subject}</button>
                </div>
                <span class="column-meta meta column-author" title={row.commit.author}>{row.commit.author}</span>
                <span class="column-meta meta column-date">{row.commit.date.slice(0, 10)}</span>
                <span class="column-meta meta mono" title={row.commit.hash}>{row.commit.hash.slice(0, 7)}</span>
              </div>
            );
          })}
          {selectedRow && (
            <div class="graph-grid detail-row" ref={detailRef} style={{ top: `${layout.insertAt}px` }}>
              <LaneContinuation row={selectedRow} width={grid.sizes.graph} step={grid.step} />
              <section id="graph-detail" class="detail-card" aria-label={selectedWorktree ? "Worktree details" : "Commit details"}>
                {selectedWorktree ? (
                  <WorktreeCard worktree={selectedWorktree} details={changes?.path === selectedWorktree.path ? changes : undefined}
                    onBranchContext={showBranchMenu}
                    onCommit={() => {
                      setFocus(null);
                      setSelection({ hash: selectedRow.commit.hash, commitWorktreePath: selectedWorktree.path });
                    }}
                  />
                ) : (
                  <CommitCard row={selectedRow} page={commitFiles} worktreePath={selection?.commitWorktreePath} />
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
      {menu && <BranchMenu x={menu.x} y={menu.y} items={menu.items} onClose={closeBranchMenu} />}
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

function CommitByline({ author, committer }: CommitPeople) {
  const same = author.name === committer.name && author.email === committer.email && author.date === committer.date;
  const identity = (role: string, person: CommitIdentity) => (
    <div class="commit-identity">
      <span class="identity-role">{role}</span>
      <span class="identity-name">{person.name}{person.email && ` <${person.email}>`}</span>
      <time dateTime={person.date} title={person.date}>
        {person.date.replace("T", " ").replace(/([+-]\d\d:\d\d)$/, " $1")}
      </time>
    </div>
  );
  return (
    <div class="commit-people">
      {identity(same ? "Author & Committer" : "Author", author)}
      {!same && identity("Committer", committer)}
    </div>
  );
}

function CommitCard({ row: { commit }, page, worktreePath }: {
  row: GraphRow; page?: CommitFilePage; worktreePath?: string;
}) {
  const requestPage = (offset: number) => send({ type: "commitFiles", hash: commit.hash, offset });
  return (
    <>
      <div class="commit-header">
        {(page?.message || commit.subject) && (
          <div class="commit-message" aria-label="Full commit message">{page?.message || commit.subject}</div>
        )}
        {page?.people && <CommitByline {...page.people} />}
      </div>
      <div class="detail-files">
        {page && <FilePreviews key={`${commit.hash}:${page.offset}`}
          files={page.files.map((file) => ({
            key: file.path, status: file.status, stats: file.stats,
            label: file.origPath ? `${file.origPath} → ${file.path}` : file.path,
            target: { kind: "commit", hash: commit.hash, path: file.path, worktreePath },
          }))}
          onPreview={previewFile} onOpen={readOnly ? undefined : openFile}
        /> }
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

function WorktreeCard({ worktree: wt, details, onCommit, onBranchContext }: {
  worktree: WorktreeSummary;
  details?: WorktreeChangePage;
  onCommit: () => void;
  onBranchContext: (event: MouseEvent, branch: GraphBranch, hash: string) => void;
}) {
  return (
    <>
      <div class="detail-header">
        <div class="detail-heading">
          <strong>{wt.name}</strong>
          <span class={`detail-status ${wt.dirty ? "detail-dirty" : ""}`}>{worktreeStatus(wt)}</span>
          <button type="button" class="text-action" onClick={onCommit}>Commit details</button>
          {!readOnly && (wt.merging ? (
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
            <>
              <button type="button" class="text-action"
                onClick={() => send({ type: "mergeIntoWorktree", path: wt.path })}
              >Merge From…</button>
              <button type="button" class="text-action"
                onClick={() => send({ type: "mergeTo", name: wt.branch!, kind: "local" })}
              >Merge To…</button>
            </>
          ))}
        </div>
        <span class="detail-meta" title={wt.path}>
          {wt.branch ? (
            <span onContextMenu={(e) => onBranchContext(e, { name: wt.branch!, kind: "local", worktreePath: wt.path }, wt.head)}>
              {wt.branch}
            </span>
          ) : "Detached HEAD"}
          {wt.ahead ? ` · ↑${wt.ahead}` : ""}{wt.behind ? ` · ↓${wt.behind}` : ""}{wt.locked ? " · Locked" : ""} · {wt.path}
        </span>
      </div>
      {wt.dirty > 0 && (
        <div class="detail-files">
          {details && <FilePreviews key={wt.path} revision={details}
            files={details.changes.map((change) => ({
              key: `${change.area}:${change.path}`, status: change.code, area: AREA[change.area],
              label: change.origPath ? `${change.origPath} → ${change.path}` : change.path,
              target: { kind: "worktree", worktreePath: wt.path, path: change.path, area: change.area },
            }))}
            onPreview={previewFile} onOpen={readOnly ? undefined : openFile}
          /> }
          {!details && <div class="muted">Loading working tree changes…</div>}
          {details && details.total > details.changes.length && (readOnly ? (
            <span class="muted">Showing {details.changes.length} of {details.total} changes</span>
          ) : (
            <button type="button" class="text-action file" onClick={() => send({ type: "revealWorktree", path: wt.path })}>
              View all changes in the sidebar
            </button>
          ))}
        </div>
      )}
    </>
  );
}

const previewFile = (target: ChangeTarget, request: number) => send({ type: "fileDiff", target, request });
const openFile = (target: ChangeTarget, diff: boolean) => send({ type: diff ? "openFileDiff" : "openChangedFile", target });

type LaneProps = { row: GraphRow; width: number; step: number };
const laneX = (lane: number, step: number) => (lane + 0.5) * step + 3;

function LaneContinuation({ row, width, step }: LaneProps) {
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
          <line key={lane} x1={laneX(lane, step)} x2={laneX(lane, step)} y1="0" y2="100%"
            stroke={PALETTE[color % PALETTE.length]} stroke-width="2" />
        ))}
      </svg>
    </div>
  );
}

const GraphCell = memo(function GraphCell({ row, width, step }: LaneProps) {
  const x = (lane: number) => laneX(lane, step);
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
