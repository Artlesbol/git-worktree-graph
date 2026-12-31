import { useRef } from "preact/hooks";
import type { ColumnWidths } from "../protocol/messages";
import { Column, ColumnLayout, columns, resetColumns, resizeColumns } from "./columnLayout";

const labels: Record<Column, string> = {
  graph: "Graph", message: "Commit message", author: "Author", date: "Date", commit: "Commit",
};

interface Drag {
  id: number;
  left: Column;
  start: number;
  grid: ColumnLayout;
  current: ColumnWidths;
}

export function GraphColumns({ grid, onResize }: {
  grid: ColumnLayout;
  onResize: (widths: ColumnWidths, save: boolean) => void;
}) {
  const drag = useRef<Drag | null>(null);
  // End on pointerup even if the editor webview delays or drops lostpointercapture.
  // Clear the ref first so that a subsequent capture event cannot save twice.
  const finish = (key: Column, event: PointerEvent) => {
    const active = drag.current;
    if (active?.id !== event.pointerId || active.left !== key) return;
    drag.current = null;
    const widths = event.type === "pointerup"
      ? resizeColumns(active.grid, active.left, event.clientX - active.start)
      : active.current;
    if (widths !== active.grid.prefs || active.current !== widths) onResize(widths, true);
  };
  return (
    <div class="graph-grid graph-columns">
      {columns.map((key) => {
        const right = grid.visible[grid.visible.indexOf(key) + 1];
        return (
          <span key={key} class={`column-head column-${key}`}>
            <span class="column-title">{labels[key]}</span>
            {grid.sizes[key] > 0 && right && (
              <span class="column-resize" role="separator" tabIndex={0} aria-orientation="vertical"
                aria-label={`Resize ${labels[key]} and ${labels[right]}`}
                aria-valuemin={grid.minimum[key]} aria-valuenow={grid.sizes[key]}
                aria-valuemax={grid.sizes[key] + grid.sizes[right] - grid.minimum[right]}
                title="Drag to resize. Double-click to reset."
                onPointerDown={(event) => {
                  if (event.button !== 0 || !event.isPrimary) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  drag.current = { id: event.pointerId, left: key, start: event.clientX, grid, current: grid.prefs };
                }}
                onPointerMove={(event) => {
                  const active = drag.current;
                  if (active?.id !== event.pointerId || active.left !== key || !(event.buttons & 1)) return;
                  active.current = resizeColumns(active.grid, key, event.clientX - active.start);
                  onResize(active.current, false);
                }}
                onPointerUp={(event) => finish(key, event)}
                onPointerCancel={(event) => finish(key, event)}
                onLostPointerCapture={(event) => finish(key, event)}
                onDblClick={() => onResize(resetColumns(grid, key), true)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    onResize(resetColumns(grid, key), true);
                  } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                    const step = event.shiftKey ? 1 : 8;
                    onResize(resizeColumns(grid, key, event.key === "ArrowLeft" ? -step : step), true);
                  } else return;
                  event.preventDefault();
                }}
              />
            )}
          </span>
        );
      })}
    </div>
  );
}
