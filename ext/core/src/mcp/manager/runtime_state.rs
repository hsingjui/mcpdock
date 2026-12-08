use crate::mcp::runtime::McpServerRuntime;
use crate::state::AppState;

pub(super) fn update_runtime(
    state: &AppState,
    server_id: i64,
    update: impl FnOnce(&mut McpServerRuntime),
) -> McpServerRuntime {
    let mut updated = McpServerRuntime::new(server_id);
    state.snapshot.send_modify(|snapshot| {
        snapshot.revision = snapshot.revision.wrapping_add(1);
        if let Some(runtime) = snapshot
            .servers
            .iter_mut()
            .find(|item| item.server_id == server_id)
        {
            update(runtime);
            updated = runtime.clone();
        } else {
            update(&mut updated);
            snapshot.servers.push(updated.clone());
        }
    });
    updated
}

pub(super) fn discovered(state: &AppState, server_id: i64) -> McpServerRuntime {
    update_runtime(state, server_id, |runtime| {
        runtime.connected = true;
        runtime.connecting = false;
        runtime.error = None;
        runtime.discovered_at = Some(chrono::Utc::now().timestamp_millis());
        runtime.capability_revision = runtime.capability_revision.wrapping_add(1);
    })
}

pub fn mark_connecting(state: &AppState, server_id: i64) -> McpServerRuntime {
    update_runtime(state, server_id, |runtime| {
        runtime.connecting = true;
        runtime.error = None;
    })
}
