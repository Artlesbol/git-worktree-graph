import { useRef } from "preact/hooks";
import type { ColumnWidths } from "../protocol/messages";
import { Column, ColumnLayout, columns, resetColumns, resizeColumns } from "./columnLayout";

const labels: Record<Column, string> = {
  graph: "Graph", message: "Commit message", author: "Author", date: "Date", commit: "Commit",
};

interface Drag {
  id: number;
  start: number;
  grid: ColumnLayout;
  current: ColumnWidths;
}

export function GraphColumns({ grid, onResize }: {
  grid: ColumnLayout;
  onResize: (widths: ColumnWidths, save: boolean) => void;
}) {
  const drag = useRef<Drag | null>(null);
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
                  if (event.button !== 0 || drag.current) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  drag.current = { id: event.pointerId, start: event.clientX, grid, current: grid.prefs };
                }}
                onPointerMove={(event) => {
                  const active = drag.current;
                  if (active?.id !== event.pointerId) return;
                  active.current = resizeColumns(active.grid, key, event.clientX - active.start);
                  onResize(active.current, false);
                }}
                onLostPointerCapture={(event) => {
                  const active = drag.current;
                  if (active?.id !== event.pointerId) return;
                  drag.current = null;
                  if (active.current !== active.grid.prefs) onResize(active.current, true);
                }}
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
