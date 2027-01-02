import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { page } from "./page.generated";

export function documentFor({ colors: c, appearance }: PluginWorkspacePanelProps["theme"]) {
  const scheme = appearance ?? "dark";
  const groups: [string, string][] = [
    ["font-family", "system-ui, sans-serif"], ["font-size", "13px"], ["editor-font-family", "monospace"],
    ["editor-background", c.surface0],
    ["sideBar-background dropdown-background input-background menu-background", c.surface1],
    ["button-secondaryBackground badge-background list-hoverBackground", c.surface2],
    ["foreground dropdown-foreground input-foreground menu-foreground badge-foreground button-secondaryForeground", c.foreground],
    ["descriptionForeground input-placeholderForeground editorLineNumber-foreground", c.foregroundMuted],
    ["contrastBorder panel-border menu-border button-secondaryHoverBackground", c.border],
    ["focusBorder textLink-foreground menu-selectionBackground list-activeSelectionBackground", c.accent],
    ["menu-selectionForeground list-activeSelectionForeground", c.accentForeground],
    ["gitDecoration-addedResourceForeground", c.statusSuccess],
    ["errorForeground gitDecoration-deletedResourceForeground", c.statusDanger],
    ["editorWarning-foreground gitDecoration-modifiedResourceForeground", c.statusWarning],
  ];
  const vars = groups.flatMap(([names, color]) =>
    names.split(" ").map(name => "--vscode-" + name + ":" + color.replace(/[<>{};]/g, "")));
  return '<style>:root{color-scheme:' + scheme + ';' + vars.join(";") + '}</style>' + page;
}
