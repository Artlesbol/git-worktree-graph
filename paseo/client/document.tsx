import { useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { HtmlFrame } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { Text, View } from "react-native";
import { getDocument, type Snapshot } from "../shared/graph";

type Props = PluginWorkspacePanelProps<{ token: string }>;

export function DocumentPanel({ params, tab, workspaceId, theme, host }: Props) {
  const read = useRpc(getDocument);
  const { data, error } = useQuery({
    queryKey: ["git-worktree-graph", host.id, workspaceId, params.token],
    queryFn: () => read({ workspaceId, token: params.token }),
    staleTime: Infinity, retry: false,
  });
  const { setTitle } = tab;
  useEffect(() => {
    if (data) setTitle((data.kind === "diff" ? "Diff · " : "") + data.name.split("/").pop());
  }, [data, setTitle]);
  const html = useMemo(() => data && renderDocument(data, theme.appearance === "light"), [data, theme.appearance]);
  const c = theme.colors;
  return <View style={{ flex: 1, backgroundColor: c.surface0 }}>
    {data && html ? <>
      <View style={{ padding: 10, gap: 4, backgroundColor: c.surface1 }}>
        <Text selectable style={{ color: c.foreground, fontWeight: "600" }}>{data.name}</Text>
        <Text selectable style={{ color: c.foregroundMuted }}>{data.label} · Read-only snapshot</Text>
        {data.truncated && <Text style={{ color: c.statusWarning }}>Showing the first 1 MiB.</Text>}
      </View>
      <HtmlFrame fill html={html} />
    </> : <Text selectable style={{ padding: 12, color: error ? c.statusDanger : c.foreground }}>
      {error?.message ?? "Loading file…"}
    </Text>}
  </View>;
}

// Use escaped text only. A repository may contain arbitrary HTML or scripts.
export function renderDocument(doc: Snapshot, light: boolean) {
  const text = doc.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const lines = text.split("\n");
  const rows = lines.map((line, index) => {
    const prefix = line.charAt(0);
    const kind = doc.kind === "revision" ? "code"
      : prefix === "@" ? "hunk" : prefix === "+" ? "add" : prefix === "-" ? "del" : "";
    return '<div class="' + kind + '">' + (doc.kind === "revision" ? '<i>' + (index + 1) + '</i>' : '') + line + '</div>';
  }).join("");
  return `<style>
    :root { color-scheme: ${light ? "light" : "dark"} }
    body { margin:0; color: ${light ? "#202732" : "#d9e2ec"}; background:${light ? "#fff" : "#171a20"} }
    main { white-space:pre; min-width:100%; width:max-content; font:13px/21px ui-monospace,monospace; tab-size:4; }
    div { min-height:21px; padding:0 14px; }
    i { user-select:none; display:inline-block; text-align:right; width:5em; margin-right:16px; opacity:.55; font-style:normal; }
    .hunk { background:#508bea26; color:${light ? "#2259ad" : "#96befa"}; margin:6px 0; }
    .add { background:#26ad5c24; color:${light ? "#116535" : "#97edaa"} }
    .del { background:#f3565424; color:${light ? "#a01c28" : "#ffabb0"} }
  </style><main>${rows || "No textual changes."}</main>`;
}
