import * as vscode from "vscode";
import { BASELINE_SCHEME, BaselineContentProvider } from "./diff";
import { WorktreeGraphPanel } from "./webview/panel";

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(
      BASELINE_SCHEME,
      new BaselineContentProvider(),
    ),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("gitWorktreeGraph.open", async () => {
      await WorktreeGraphPanel.show();
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("gitWorktreeGraph.refresh", async () => {
      await WorktreeGraphPanel.refreshCurrent();
    }),
  );
}

export function deactivate(): void {}
