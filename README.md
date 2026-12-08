# MCPDock

**[中文](README_zh.md)**

A lightweight, minimal desktop application for managing, monitoring, and exposing MCP (Model Context Protocol) servers. Built with **Tauri 2 + Vue 3 + Rust** — small footprint, fast startup, clean UI.

---

## What is MCPDock?

[MCP](https://modelcontextprotocol.io) is an open protocol that standardizes how applications provide context to LLMs. MCPDock gives you a visual, desktop-native way to:

- Manage all your MCP servers in one place
- Run a local HTTP gateway that aggregates multiple servers into group endpoints
- Discover tools, prompts, and resources automatically
- Import, export, and organize server configurations

Instead of editing JSON files manually, you get a clean, clutter-free UI with system-tray integration, dark mode, and full bilingual support. Designed to stay out of your way.

## Overview

![MCPDock Overview](assets/Illustration_en.jpg)

---

## Screenshots

### macOS

**MCP Server Management**

Register STDIO and Streamable HTTP servers, connect/disconnect individually, and monitor status in real time.

![MCP Server Management on macOS](assets/mac_mcp.png)

**Group & Gateway Management**

Create groups, assign servers, and expose them through dedicated Streamable HTTP endpoints with optional Bearer authentication.

![Group Management on macOS](assets/mac_group.png)

**Settings**

Configure the gateway port, language, tool-name separator, auth token, proxy, timeout, and keep-alive.

![Settings on macOS](assets/mac_setting.png)

### Windows

**MCP Server Management on Windows**

![MCP Management on Windows](assets/win.png)

---

## Highlights

- 🪶 **Lightweight** — Native desktop app with a tiny footprint thanks to Tauri 2 and Rust
- ⚡ **Fast** — Near-instant cold start and smooth real-time status updates
- 🧹 **Clean UI** — No distractions, no bloat. Everything is one click away
- 🌐 **Bilingual** — Full Chinese and English support with auto-detection

## Features

### MCP Server Management

- **Add & Configure** — Register MCP servers via two transport types:
  - **STDIO** — Launch a local child process (e.g., `npx`, `python`, `uvx`). Supports command arguments and environment variables.
  - **Streamable HTTP** — Connect to a remote MCP server over HTTP. Supports custom request headers.
- **Connect / Disconnect / Toggle** — Start, stop, or enable/disable servers individually. Enabled servers auto-connect on application launch.
- **Capability Discovery** — After connecting, the app automatically discovers and stores each server's capabilities:
  - **Tools** — invoke from the built-in tool runner
  - **Prompts** — view and call with arguments
  - **Resources & Resource Templates** — static URIs and parameterized URI templates
- **Import / Export** — Batch import servers from JSON, or export your server list for backup and sharing.
- **Search & Filter** — Search servers by name with real-time filtering.
- **Direct Tool Invocation** — Call any discovered tool directly inside the app with a structured input form.

### Streamable HTTP Gateway

- **Group-based endpoint routing** — Each MCP group is exposed as a dedicated Streamable HTTP endpoint at `http://localhost:{port}/mcp/{group_name}`.
- **Optional Bearer Token authentication** — Protect all gateway endpoints with a configurable auth token.
- **Tool name prefixing** — Tools from different servers within a group are prefixed with the server name + configurable separator to avoid naming collisions (e.g., `server__tool_name`).
- **Configurable port** — Choose any available port. Live reloads when settings change or groups are modified.
- **Protocol compatibility** — Supports MCP `2026-07-28` while retaining legacy session support. Upstream STDIO and Streamable HTTP connections try the new discovery flow first and fall back to `initialize` for legacy servers.
- **Browser access** — The gateway accepts `Origin` headers from loopback addresses only. Native clients that omit `Origin` are unaffected.

### Group Management

- **Multi-server aggregation** — Create groups, assign member MCP servers, and all member tools/prompts/resources are available through the group endpoint.
- **Live reload** — Gateway automatically restarts when groups are created, updated, or deleted.
- **Member toggle** — Quickly add or remove servers from a group without re-creating it.

### Settings

| Setting              | Description                              | Default  |
| -------------------- | ---------------------------------------- | -------- |
| Language             | UI language (Chinese / English / System) | System   |
| Theme                | Light / Dark / System                    | System   |
| Gateway Port         | HTTP listen port for the gateway         | 3100     |
| Separator            | Prefix separator for group tool names    | `__`     |
| Auth Token           | Bearer token for gateway endpoints       | —        |
| Request Timeout      | Connection / tool-call timeout           | 60 s     |
| Keep-alive Interval  | Periodic ping to keep connections alive  | Disabled |
| HTTP Proxy           | Proxy for Streamable HTTP servers        | —        |
| Auto Start           | Launch app on system boot                | Off      |
| Show Window on Start | Show or hide window after auto launch    | Off      |

### System Tray

- Close the window to hide to the system tray rather than exiting.
- Left-click the tray icon or use the tray menu to restore the window.
- macOS: Dock icon hides when window is hidden (Accessory mode).
- Windows: Supports both light and dark tray menu themes.

### Single Instance

- Only one application instance runs at a time. Launching again brings the existing window to the foreground.

### Internationalization

- Full Chinese (zh-CN) and English (en) UI support via `vue-i18n`.
- Language auto-detects from the OS or can be switched manually.

### Appearance

- **Light / Dark / System** theme support with Tailwind CSS 4.
- Native title bar on macOS; custom title-less frame on Windows for a cleaner look.

---

## Development

The current source uses nsh 0.8.1 with a TSX UI and Rust native module. The installation links and screenshots are for the existing Tauri release. Development requires [nsh 0.8.1](https://github.com/longbridge/nsh/releases/tag/v0.8.1) and Rust 1.97 or newer.

```bash
nsh run
nsh check
cargo check --locked --manifest-path ext/core/Cargo.toml
```

## Installation

### macOS (Homebrew)

```bash
brew install --cask hsingjui/tap/mcpdock
```

> **macOS Note:** MCPDock is not currently signed with an Apple Developer certificate. After downloading and moving `MCPDock.app` to `/Applications`, run the following command in Terminal to remove the quarantine attribute:
>
> ```bash
> xattr -rd com.apple.quarantine /Applications/MCPDock.app
> ```

---

## Architecture

- `App.tsx` is the nsh entry point; `src/` contains the TSX UI and state.
- `nsh.json` loads `ext/core` as a local dependency. Its `core` module exposes `McpDock` for server and group management, settings, backups and runtime snapshots.
- The native crate owns SQLite, upstream MCP connections and the local Axum gateway. It uses a new data directory and does not open or migrate the old application database.

### Gateway Request Flow

```
Client → POST http://localhost:3100/mcp/my-group (Streamable HTTP)
    → Axum router
    → Auth middleware (Bearer token check)
    → GroupHandler::call_tool
        → Parse prefixed tool name → resolve server
        → Get or connect upstream MCP client
        → Forward call → return result
```

## Community

[linux.do](https://linux.do)

---

## License

MIT
