use std::sync::Arc;

use nsh_core::{element::JsObject, JsonValue};

use crate::db::mcp_server::{McpServerInput, McpServerRow};
use crate::db::{mcp_group, mcp_server};
use crate::mcp::manager;
use crate::state::AppState;

#[derive(Debug, JsObject)]
pub struct CallToolResult {
    pub content: Vec<JsonValue>,
    pub is_error: Option<bool>,
}

pub async fn update_server(
    state: &Arc<AppState>,
    id: i64,
    input: McpServerInput,
) -> Result<McpServerRow, String> {
    let (before, row) = {
        let mut db = state.db.lock().map_err(|_| "Failed to lock database")?;
        let tx = db.transaction().map_err(|error| error.to_string())?;
        let before = mcp_server::get(&tx, id).map_err(|error| format!("{error:#}"))?;
        let after = mcp_server::update(&tx, id, &input).map_err(|error| format!("{error:#}"))?;
        if before.name != after.name {
            mcp_group::rename_server_in_all_groups(&tx, id, &after.name)
                .map_err(|error| format!("{error:#}"))?;
        }
        tx.commit().map_err(|error| error.to_string())?;
        (before, after)
    };
    let connection_changed = before.transport_type != row.transport_type
        || before.command != row.command
        || before.args != row.args
        || before.env != row.env
        || before.url != row.url
        || before.headers != row.headers;
    if row.enabled && (!before.enabled || connection_changed) {
        manager::mark_connecting(state, id);
        let state = Arc::clone(state);
        tokio::spawn(async move {
            if let Ok(_connection) = state.connection_guard(id).await {
                let _ = manager::connect(&state, id).await;
            }
        });
    } else if before.enabled && !row.enabled {
        let _connection = state.connection_guard(id).await?;
        let _ = manager::disconnect(state, id).await;
    }
    Ok(row)
}

pub async fn delete_server(state: &AppState, id: i64) -> Result<(), String> {
    let _connection = state.connection_guard(id).await?;
    {
        let mut db = state.db.lock().map_err(|_| "Failed to lock database")?;
        let tx = db.transaction().map_err(|error| error.to_string())?;
        mcp_group::remove_server_from_all_groups(&tx, id).map_err(|error| error.to_string())?;
        mcp_server::delete(&tx, id).map_err(|error| error.to_string())?;
        tx.commit().map_err(|error| error.to_string())?;
    }
    let _ = manager::disconnect(state, id).await;
    state.remove_runtime(id);
    Ok(())
}
