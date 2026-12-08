# nsh 后端接入

nsh 0.8.1 以根目录的 `App.tsx` 为入口，通过 `nsh.json` 的 `dependencies` 加载 `ext/core`。前端从 `core` 导入 `McpDock`，参数和返回类型以 `.nsh/types/` 中生成的声明为准。当前没有 nsh 安装包工作流。

- 在应用层创建并持有 `McpDock`，不随窗口销毁。构造时初始化 SQLite、启动网关，并连接已启用的上游；显式退出时等待 `shutdown()`。地址绑定失败不阻止应用启动，错误会写入网关状态。
- 先读 `runtimeSnapshot()`，再用 `waitForRuntime(revision)` 等下一份快照。修订号已变化时立即返回；快照可以合并中间状态，不是逐事件日志。服务的 `capabilityRevision` 变化时重新读取其能力列表。
- 配置管理、连接和能力发现、工具调用、网关重启、设置和 JSON 备份均由 Rust 提供。用户选择备份文件后再调用原生方法；只导入可信备份，已启用的 STDIO 配置可启动本地命令，且备份可包含凭据。
- 数据目录为系统应用数据目录下的 `com.hsingjui.mcpdock.nsh`，debug 使用 `com.hsingjui.mcpdock.nsh.dev`；网关默认端口分别为 `3100` 和 `13100`。不读取或迁移旧 SQLite，不提供 Tauri IPC 适配层。
- 网关仍提供 `/mcp` 与 `/mcp/{group}`，沿用现有 MCP 协议和 Bearer 鉴权。它仍监听 `0.0.0.0`，浏览器 Origin 限制不等于仅本机可访问；暴露给其他设备时应启用鉴权。
