import { useEffect, useState } from "preact/hooks";
import { ChangeTarget, HostMessage, PROTOCOL_VERSION } from "../protocol/messages";

export interface ChangedFileRow {
  key: string;
  status: string;
  label: string;
  area?: string;
  target: ChangeTarget;
}

type DiffMessage = Extract<HostMessage, { type: "fileDiff" }>;
let nextRequest = 0;

export function FilePreviews({ files, revision, onPreview, onOpen }: {
  files: ChangedFileRow[];
  revision?: object;
  onPreview: (target: ChangeTarget, request: number) => void;
  onOpen: (target: ChangeTarget, diff: boolean) => void;
}) {
  const [active, setActive] = useState<{ key: string; request: number; result?: DiffMessage } | null>(null);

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
            </button>
            {expanded && (
              <div id="inline-file-preview" class="file-preview" aria-label={`Diff for ${file.target.path}`}>
                <div class="file-preview-actions">
                  <button type="button" class="text-action" onClick={() => onOpen(file.target, false)}>Open file</button>
                  <button type="button" class="text-action" onClick={() => onOpen(file.target, true)}>Open full diff</button>
                </div>
                <Patch result={active?.result} />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

function Patch({ result }: { result?: DiffMessage }) {
  if (!result) return <div class="muted" role="status">Loading diff…</div>;
  if (result.error) return <div class="error" role="alert">{result.error}</div>;
  const preview = result.preview;
  if (preview?.binary) return <div class="muted">Binary file. Open it in the editor to inspect it.</div>;
  if (!preview?.lines.length) return <div class="muted">No textual changes.</div>;
  return (
    <>
      <pre class="diff-patch" aria-label="Patch">
        {preview.lines.map((line, index) => (
          <span class={`diff-line ${lineClass(line)}`} key={index}>{line || " "}</span>
        ))}
      </pre>
      {preview.truncated && <div class="muted">Preview limited to the start of the diff.</div>}
    </>
  );
}

function lineClass(line: string): string {
  if (line.startsWith("@@")) return "diff-hunk";
  if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ") || line.startsWith("index ")) return "diff-context";
  if (line.startsWith("+")) return "diff-added";
  if (line.startsWith("-")) return "diff-removed";
  return "diff-context";
}
