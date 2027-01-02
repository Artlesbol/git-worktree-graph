import type { WebviewMessage } from "../protocol/messages";

interface HostBridge {
  postMessage(message: WebviewMessage): void;
}

declare function acquireVsCodeApi(): HostBridge;

export const readOnly = typeof acquireVsCodeApi !== "function";
export const host: HostBridge = readOnly
  ? { postMessage: message => window.parent.postMessage(message, "*") }
  : acquireVsCodeApi();
