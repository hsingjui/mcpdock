use nsh_core::prelude::*;

mod db;
mod gateway;
mod host;
mod mcp;
mod process_env;
mod services;
mod state;

#[native_module("core")]
fn native(registry: &mut Registry) {
    registry.class::<host::McpDock>();
}
