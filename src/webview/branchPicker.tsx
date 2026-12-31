import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { branchKey, type GraphBranch } from "../protocol/messages";
import { findBranches } from "./branchSearch";

export function BranchPicker({ branches, followed, onSelect, onFollow, onContext }: {
  branches: GraphBranch[];
  followed: ReadonlySet<string>;
  onFollow: (branch: GraphBranch) => void;
  onContext: (event: MouseEvent, branch: GraphBranch) => void;
  onSelect: (branch: GraphBranch) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const optionsRef = useRef<HTMLUListElement>(null);
  const options = useMemo(() => {
    if (query.trim() || followed.size === 0) return findBranches(branches, query);
    const pinned = branches.filter((branch) => followed.has(branchKey(branch)));
    return [...pinned, ...findBranches(branches.filter((branch) => !followed.has(branchKey(branch))), "", Math.max(0, 12 - pinned.length))];
  }, [branches, query, followed]);
  const active = Math.min(index, Math.max(0, options.length - 1));

  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey ||
        (e.target instanceof Element && e.target.closest("input, select, textarea, [contenteditable=true]"))) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  useEffect(() => {
    if (open) optionsRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const select = (branch: GraphBranch) => {
    setQuery(branch.name);
    setOpen(false);
    onSelect(branch);
  };

  return (
    <div class="branch-picker" onFocusOut={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
    }}>
      <input class="toolbar-control branch-search" type="text" ref={inputRef}
        role="combobox" aria-label="Find branch" aria-autocomplete="list"
        aria-expanded={open} aria-controls="branch-options"
        aria-activedescendant={open && options.length ? `branch-option-${active}` : undefined}
        placeholder="Find branch" title="Find branch (/) · Shift+Enter to follow"
        value={query} onFocus={(e) => { setOpen(true); e.currentTarget.select(); }}
        onClick={() => setOpen(true)}
        onInput={(e) => { setQuery(e.currentTarget.value); setIndex(0); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.isComposing) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            if (open) setIndex(Math.max(0, Math.min(options.length - 1, active + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (open && e.key === "Enter" && options[active]) {
            e.preventDefault();
            if (e.shiftKey) onFollow(options[active]);
            else select(options[active]);
          } else if (open && e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
      <kbd class="branch-shortcut" aria-hidden="true">/</kbd>
      <ul class="branch-options" ref={optionsRef} id="branch-options" role="listbox" aria-label="Matching branches" hidden={!open}>
        {open && options.map((branch, i) => (
          <li class="branch-option" id={`branch-option-${i}`} key={`${branch.kind}:${branch.name}`}
            role="option" aria-selected={i === active}
            title={branch.worktreePath ?? branch.name}
            onMouseDown={(e) => e.preventDefault()} onClick={() => select(branch)}
            onContextMenu={(e) => { setOpen(false); onContext(e, branch); }}
          >
            <span class="branch-name">{branch.name}</span>
            {branch.worktreePath ? (
              <span class="branch-kind branch-kind-wt">Worktree</span>
            ) : branch.kind === "remote" ? (
              <span class="branch-kind">Remote</span>
            ) : null}
            <button type="button" class="follow-branch" tabIndex={-1}
              aria-pressed={followed.has(branchKey(branch))}
              aria-label={`${followed.has(branchKey(branch)) ? "Unfollow" : "Follow"} ${branch.name}`}
              title={followed.has(branchKey(branch)) ? "Unfollow branch" : "Follow branch"}
              onClick={(e) => { e.stopPropagation(); onFollow(branch); }}
            >{followed.has(branchKey(branch)) ? "★" : "☆"}</button>
          </li>
        ))}
        {open && options.length === 0 && <li class="muted" role="presentation">No matching branches</li>}
      </ul>
    </div>
  );
}
