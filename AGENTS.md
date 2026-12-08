# MCPDock — AI Agent Guide

MCPDock manages MCP servers and groups and exposes them through a Streamable HTTP gateway. The active desktop app uses **nsh 0.8.1 + TSX + Rust**. Published Tauri versions are historical; do not restore their IPC, Vue build, or database migration.

## Project entry points

- `App.tsx` — nsh entry, application lifecycle, and window layout.
- `src/views/` and `src/ui/` — feature views and shared components. Reuse `src/theme.ts` and `src/motion.ts` for theme and interaction styles.
- `src/state/` — reactive projection of Rust state; keep unsaved form and view state local.
- `ext/core/` — the Rust crate registered in `nsh.json`. Its `src/lib.rs` exports the `core` module; `src/host.rs` defines the `McpDock` API. For bridge, runtime, or backup changes, read [nsh backend integration](docs/nsh-backend.md).
- `.nsh/` — generated types and build output; regenerate through nsh rather than editing it.

## Boundaries

- Rust owns saved configuration, SQLite, MCP clients, and gateway tasks. Keep the `McpDock` instance application-scoped, not tied to a window. Read `runtimeSnapshot()` then subscribe with `waitForRuntime(revision)`; snapshots may coalesce changes.
- Use generated `core` declarations in TSX, not duplicate handwritten bridge types. Keep TypeScript strict and use existing nsh primitives and signals.
- Keep SQLite's synchronous lock short and release it before `.await`. Put query/schema changes in `db/`, MCP lifecycle changes in `mcp/`, and gateway routing/forwarding in `gateway/` within the crate. Do not couple those modules to window lifecycle.

## Development commands

Use nsh 0.8.1 and Rust 1.97 or newer. From the repository root: `nsh run` to launch, `nsh check` for the app, `cargo check --locked --manifest-path ext/core/Cargo.toml` for the crate. `pnpm` is only for Biome tooling.

<!-- TRELLIS:START -->

# Trellis Instructions

These instructions are for AI assistants working in this project.

This project is managed by Trellis. The working knowledge you need lives under `.trellis/`:

- `.trellis/workflow.md` — development phases, when to create tasks, skill routing
- `.trellis/spec/` — package- and layer-scoped coding guidelines (read before writing code in a given layer)
- `.trellis/workspace/` — per-developer journals and session traces
- `.trellis/tasks/` — active and archived tasks (PRDs, research, jsonl context)

If a Trellis command is available on your platform (e.g. `/trellis:finish-work`, `/trellis:continue`), prefer it over manual steps. Not every platform exposes every command.

If you're using Codex or another agent-capable tool, additional project-scoped helpers may live in:

- `.agents/skills/` — reusable Trellis skills
- `.codex/agents/` — optional custom subagents

Managed by Trellis. Edits outside this block are preserved; edits inside may be overwritten by a future `trellis update`.

<!-- TRELLIS:END -->
