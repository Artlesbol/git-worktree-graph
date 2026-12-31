import { useEffect, useRef } from "preact/hooks";

export interface BranchMenuItem {
  label: string;
  run: () => void;
}

export function BranchMenu({ x, y, items, onClose }: {
  x: number;
  y: number;
  items: BranchMenuItem[];
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = menu.current;
    if (!element) return;
    const maxX = Math.max(4, window.innerWidth - element.offsetWidth - 4);
    const maxY = Math.max(4, window.innerHeight - element.offsetHeight - 4);
    element.style.left = `${Math.max(4, Math.min(x, maxX))}px`;
    element.style.top = `${Math.max(4, Math.min(y, maxY))}px`;
    element.querySelector("button")?.focus();
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !element.contains(event.target)) onClose();
    };
    window.addEventListener("pointerdown", closeOutside);
    return () => window.removeEventListener("pointerdown", closeOutside);
  }, [x, y, items, onClose]);

  return (
    <div class="graph-context-menu" role="menu" aria-label="Branch actions" ref={menu}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const next = (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
          buttons[next]?.focus();
          event.preventDefault();
        }
      }}
    >
      {items.map((item) => (
        <button type="button" role="menuitem" key={item.label} onClick={() => { onClose(); item.run(); }}>
          {item.label}
        </button>
      ))}
    </div>
  );
}
