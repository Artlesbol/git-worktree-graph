# git-worktree-graph

VS Code 插件：在 Git Graph 风格视图里标出每个 branch 是否有 worktree，并支持查看、编辑该 worktree 的未提交改动。

## Paseo 工程约束

本项目遵循 [Paseo 工程约束](../ai-foundry/sops/development/paseo-based-dev/README.md)：

- 所有临时文件保存在 `.tmp/`。
- **本项目例外：不需要基于 worktree 开发**（项目轻量），直接在仓库工作目录开发即可。
- 任何新建目录的行为须先由用户确认。
- 所有 subagent 优先使用 Paseo 工具（如 `create_agent`）启动。
- 主控程序放权，布置完任务后等待汇报；执行程序仅在完成里程碑或遇到严重问题时汇报。
- 定时任务优先使用 Paseo 工具建立心跳（如 `create_heartbeat`）。

## 项目约定

- **每个功能和每个修复都必须单独 commit**，commit 信息清晰说明改动内容。

- 从零实现，不引入 `vscode-git-graph` 源码。
- Git 数据一律通过 `git` CLI 读取，优先 `--porcelain` / `-z` 输出。
- Worktree 是一等公民：branch 列表、改动查看、Diff 编辑都围绕 worktree 路径展开。
- Diff 右侧必须指向该 worktree 磁盘上的真实文件，保证可直接编辑保存。

## 架构约定

- `src/core/` 必须保持纯 Node，**禁止 import `vscode`**；所有 git 访问通过 `GitRunner`。
- 发现策略以 git 命令为准，不用文件系统遍历（`.gitignore` 下的 worktree / AGENTS.md 也要能识别）。
- Host 与 Webview 通过 `src/protocol/messages.ts` 通信，Webview 消息必须经 `parseWebviewMessage` 校验。
- 新增解析器/服务须配套 `test/` 下的 vitest（集成测试使用真实临时仓库）。
- 提交前运行 `npm run check && npm test`。
