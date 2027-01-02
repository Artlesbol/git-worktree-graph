import { Platform } from "react-native";

declare const window: {
  localStorage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
};
const recent = new Map<string, string>();

export function lastWorkspace(host: string, id?: string) {
  const key = "git-worktree-graph:" + host;
  if (id) recent.set(key, id);
  if (Platform.OS === "web") {
    try {
      if (id) window.localStorage.setItem(key, id);
      return window.localStorage.getItem(key);
    } catch { /* Storage is optional on restricted clients. */ }
  }
  return recent.get(key);
}
