import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { FileLineStats } from "../core/model/types";
import { ChangeTarget, HostMessage, PROTOCOL_VERSION } from "../protocol/messages";
import { changedPatchLines, splitPatch } from "./splitPatch";

export interface ChangedFileRow {
  key: string;
  status: string;
  label: string;
  area?: string;
  stats?: FileLineStats;
  target: ChangeTarget;
}

type DiffMessage = Extract<HostMessage, { type: "fileDiff" }>;
let nextRequest = 0;
const SPLIT_MIN_WIDTH = 740;
let lastPreviewSize: { width?: number; height: number } = { height: 240 };

export function FilePreviews({ files, revision, onPreview, onOpen }: {
  files: ChangedFileRow[];
  revision?: object;
  onPreview: (target: ChangeTarget, request: number) => void;
  onOpen?: (target: ChangeTarget, diff: boolean) => void;
}) {
  const [active, setActive] = useState<{ key: string; request: number; result?: DiffMessage } | null>(null);
  const removedWidth = Math.max(2, ...files.map(({ stats }) =>
    stats && stats !== "binary" ? String(stats.removed).length : 0)) + 1;

  useEffect(() => {
    const receive = (event: MessageEvent<HostMessage>) => {
      const message = event.data;
      if (message?.v === PROTOCOL_VERSION && message.type === "fileDiff") {
        setActive((current) => current?.request === message.request ? { ...current, result: message } : current);
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);

  const load = (file: ChangedFileRow) => {
    const request = ++nextRequest;
    setActive({ key: file.key, request });
    onPreview(file.target, request);
  };

  useEffect(() => {
    if (!revision || !active) return;
    const file = files.find((entry) => entry.key === active.key);
    if (file) load(file);
    else setActive(null);
  }, [revision]);

  return (
    <>
      {files.map((file) => {
        const expanded = active?.key === file.key;
        return (
          <div class="file-entry" key={file.key}>
            <button type="button" class="file" title={file.label}
              aria-expanded={expanded} aria-controls={expanded ? "inline-file-preview" : undefined}
              onClick={() => {
                if (expanded) {
                  setActive(null);
                } else {
                  load(file);
                }
              }}
            >
              <span class={`st st-${file.status}`}>{file.status}</span>
              <span class="file-path">{file.label}</span>
              {file.area && <span class="file-area">{file.area}</span>}
              {file.stats === "binary" ? (
                <span class="file-binary">Binary</span>
              ) : file.stats && (
                <span class="file-counts" style={{ gridTemplateColumns: `auto ${removedWidth}ch` }}
                  title={`${file.stats.added} additions, ${file.stats.removed} deletions`}>
                  <span class="patch-additions">+{file.stats.added}</span>
                  <span class="patch-deletions">−{file.stats.removed}</span>
                </span>
              )}
            </button>
            {expanded && (
              <ResizablePreview file={file} result={active?.result} onOpen={onOpen} />
            )}
          </div>
        );
      })}
    </>
  );
}

function ResizablePreview({ file, result, onOpen }: {
  file: ChangedFileRow;
  result?: DiffMessage;
  onOpen?: (target: ChangeTarget, diff: boolean) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const [size, setSize] = useState(lastPreviewSize);
  const [wide, setWide] = useState(false);
  const lines = result?.preview?.lines;
  const patch = useMemo(() => changedPatchLines(lines ?? []), [lines]);
  const totals = file.stats && file.stats !== "binary" ? file.stats : patch;
  const partial = result?.preview?.truncated && !file.stats;
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    const measure = () => setWide(element.clientWidth >= SPLIT_MIN_WIDTH);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    return () => resize.disconnect();
  }, []);

  const resizeTo = (width: number, height: number) => {
    const availableWidth = Math.max(0, (panel.current?.parentElement?.clientWidth ?? width) - 4);
    const maxHeight = Math.max(140, Math.min(650, Math.floor(window.innerHeight * 0.62)));
    const next = {
      width: Math.round(Math.min(availableWidth, Math.max(Math.min(275, availableWidth), width))),
      height: Math.round(Math.min(maxHeight, Math.max(140, height))),
    };
    lastPreviewSize = next;
    setSize(next);
  };

  return (
    <div id="inline-file-preview" class="file-preview" ref={panel}
      aria-label={`Diff for ${file.target.path}`}
      style={{ width: size.width === undefined ? undefined : `${size.width}px`, height: `${size.height}px` }}
    >
      <div class="file-preview-actions">
        {result?.preview && !result.preview.binary && (
          <span class="patch-counts" role="status"
            aria-label={`${totals.added} additions, ${totals.removed} deletions${partial ? " in preview" : ""}`}
            title={partial ? "Counts for the visible preview" : "Lines changed"}
          >
            <span class="patch-additions">+{totals.added}</span>
            <span class="patch-deletions">−{totals.removed}</span>
          </span>
        )}
        {onOpen && <>
        <button type="button" class="text-action file-preview-action" onClick={() => onOpen(file.target, false)}
          title="Open the working file in the editor and reveal it in Explorer">
          <PreviewIcon kind="file" /> Open file
        </button>
        <button type="button" class="text-action file-preview-action" onClick={() => onOpen(file.target, true)}>
          <PreviewIcon kind="diff" /> Open full diff
        </button>
        </>}
      </div>
      <div class="file-preview-body"><Patch result={result} wide={wide} patch={patch} /></div>
      <div class="preview-resize-bar">
        <button type="button" class="preview-resize" aria-label="Resize diff preview"
          title="Drag to resize. Arrow keys also adjust width and height."
          onPointerDown={(event) => {
            const element = panel.current;
            if (event.button !== 0 || !element) return;
            drag.current = { x: event.clientX, y: event.clientY, width: element.offsetWidth, height: element.offsetHeight };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (start) resizeTo(start.width + event.clientX - start.x, start.height + event.clientY - start.y);
          }}
          onLostPointerCapture={() => { drag.current = null; }}
          onKeyDown={(event) => {
            const element = panel.current;
            if (!element || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
            event.preventDefault();
            const dx = event.key === "ArrowLeft" ? -24 : event.key === "ArrowRight" ? 24 : 0;
            const dy = event.key === "ArrowUp" ? -24 : event.key === "ArrowDown" ? 24 : 0;
            resizeTo(element.offsetWidth + dx, element.offsetHeight + dy);
          }}
        />
      </div>
    </div>
  );
}

function PreviewIcon({ kind }: { kind: "file" | "diff" }) {
  return (
    <svg class="preview-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor"
      stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {kind === "file" ? (
        <path d="M4 1.8h5l3 3v9.4H4z M9 1.8v3h3 M6.4 8.5h3.2 M6.4 11h3.2" />
      ) : (
        <path d="M2 3h5v10H2z M9 3h5v10H9z M3.5 8h2 M10.5 8h2 M11.5 7v2" />
      )}
    </svg>
  );
}

function Patch({ result, wide, patch }: {
  result?: DiffMessage; wide: boolean; patch: ReturnType<typeof changedPatchLines>;
}) {
  if (!result) return <div class="muted" role="status">Loading diff…</div>;
  if (result.error) return <div class="error" role="alert">{result.error}</div>;
  const preview = result.preview;
  if (preview?.binary) return <div class="muted">Binary file. Open it in the editor to inspect it.</div>;
  if (!preview?.lines.length || patch.changes.length === 0) return <div class="muted">No textual changes in this preview.</div>;
  return (
    <>
      {wide && !patch.combined ? (
        <SideBySide lines={preview.lines} />
      ) : (
        <pre class="diff-patch" aria-label="Patch">
          {patch.changes.map((line, index) => (
            <span class={`diff-line diff-${line.kind}`} key={index}>{line.text}</span>
          ))}
        </pre>
      )}
      {preview.truncated && <div class="muted">Preview limited to the start of the diff.</div>}
    </>
  );
}

function SideBySide({ lines }: { lines: string[] }) {
  const rows = useMemo(() => splitPatch(lines).flatMap((row) =>
    row.kind === "pair" && (row.before?.change || row.after?.change) ? [row] : [],
  ), [lines]);
  return (
    <table class="diff-split" aria-label="Side-by-side diff">
      <thead><tr><th scope="col">Before</th><th scope="col">After</th></tr></thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index}>
            {[row.before, row.after].map((cell, side) => (
              <td key={side} class={cell?.change ? `diff-${cell.change}` : cell ? undefined : "diff-empty"}>
                {cell && (
                  <div class="diff-split-cell">
                    <span class="diff-line-number">{cell.number}</span>
                    <span>{cell.text || " "}</span>
                  </div>
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
