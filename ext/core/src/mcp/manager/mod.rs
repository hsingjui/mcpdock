mod discovery;
mod runtime_state;
mod transport;

use std::sync::{Arc, Weak};
use std::time::Duration;

use anyhow::{bail, Context};
use rmcp::service::Peer;
use rmcp::RoleClient;
use tokio::task::JoinSet;
use uuid::Uuid;

use crate::db::{mcp_capability, mcp_server};
use crate::mcp::runtime::{DiscoveryResult, McpClientHolder, McpServerRuntime};
use crate::services::mcp::CallToolResult;
use crate::state::AppState;

pub use runtime_state::mark_connecting;

pub async fn connect(state: &Arc<AppState>, server_id: i64) -> anyhow::Result<McpServerRuntime> {
    let server = {
        let db = state
            .db
            .lock()
            .map_err(|_| anyhow::anyhow!("Failed to lock database"))?;
        mcp_server::get(&db, server_id)?
    };
    if !server.enabled {
        bail!("MCP server {server_id} is disabled");
    }
    if state.shutdown.is_cancelled() {
        bail!("MCPDock is shutting down");
    }

    let _ = disconnect(state, server_id).await;
    runtime_state::update_runtime(state, server_id, |runtime| runtime.connecting = true);

    let connect = async {
        let client = match server.transport_type.as_str() {
            "stdio" => {
                let fut = transport::connect_stdio(&server);
                match request_timeout(state).await {
                    Some(duration) => {
                        tokio::time::timeout(duration, fut).await.with_context(|| {
                            format!("Connection timed out after {}ms", duration.as_millis())
                        })?
                    }
                    None => fut.await,
                }
                .context("Failed to connect stdio MCP server")?
            }
            "streamable_http" => transport::connect_streamable_http(state, &server).await?,
            other => bail!("Unsupported transport type: {other}"),
        };

        // Refresh and keep-alive must query the upstream server, not its cached response.
        client
            .peer()
            .set_response_cache_config(rmcp::ClientCacheConfig::disabled())
            .await;
        let discovered = discovery::discover_capabilities(&client, state).await?;
        let keep_alive = {
            let settings = state.settings.read().await;
            settings
                .keep_alive_enabled
                .then(|| Duration::from_millis(settings.keep_alive_interval_ms))
        };
        let mut clients = state.clients.lock().await;
        if state.shutdown.is_cancelled() {
            bail!("MCPDock is shutting down");
        }
        save_capabilities(state, server_id, &discovered)?;

        let connection_id = Uuid::new_v4();
        let peer = client.peer().clone();
        let mut holder = McpClientHolder::new(client, connection_id);
        if let Some(interval) = keep_alive {
            let peer = peer.clone();
            holder.keep_alive_handle = Some(tokio::spawn(async move {
                let mut ticker = tokio::time::interval(interval);
                ticker.tick().await;
                loop {
                    ticker.tick().await;
                    if let Err(error) = peer.list_all_tools().await {
                        eprintln!("Keep-alive ping failed for server {server_id}: {error}");
                    }
                }
            }));
        }
        holder.monitor_handle = Some(spawn_runtime_monitor(
            Arc::downgrade(state),
            server_id,
            connection_id,
            peer,
        ));
        clients.insert(server_id, holder);
        Ok(runtime_state::discovered(state, server_id))
    };
    let result = tokio::select! {
        biased;
        () = state.shutdown.cancelled() => Err(anyhow::anyhow!("MCPDock is shutting down")),
        result = connect => result,
    };

    if let Err(error) = &result {
        runtime_state::update_runtime(state, server_id, |runtime| {
            runtime.connecting = false;
            runtime.error = Some(format!("{error:#}"));
        });
    }
    result
}

pub async fn disconnect(state: &AppState, server_id: i64) -> anyhow::Result<McpServerRuntime> {
    let holder = state.clients.lock().await.remove(&server_id);
    let runtime = runtime_state::update_runtime(state, server_id, |runtime| {
        runtime.connected = false;
        runtime.connecting = false;
        runtime.error = None;
        runtime.discovered_at = None;
    });
    if let Some(mut holder) = holder {
        holder.close().await?;
    }
    Ok(runtime)
}

pub async fn refresh(state: &AppState, server_id: i64) -> anyhow::Result<McpServerRuntime> {
    let (connection_id, peer) = connected_peer(state, server_id).await?;
    let discovered = discovery::discover_capabilities_from_peer(&peer, state).await?;
    let clients = state.clients.lock().await;
    if clients
        .get(&server_id)
        .is_none_or(|holder| holder.connection_id != connection_id)
    {
        bail!("MCP server {server_id} connection changed during discovery");
    }
    save_capabilities(state, server_id, &discovered)?;
    Ok(runtime_state::discovered(state, server_id))
}

pub async fn connect_enabled_servers(state: &Arc<AppState>) -> anyhow::Result<()> {
    let ids = {
        let db = state
            .db
            .lock()
            .map_err(|_| anyhow::anyhow!("Failed to lock database"))?;
        mcp_server::list_enabled(&db)?
            .into_iter()
            .map(|server| server.id)
            .collect()
    };
    connect_servers(state, ids).await;
    Ok(())
}

pub async fn connect_servers(state: &Arc<AppState>, ids: Vec<i64>) {
    let mut tasks = JoinSet::new();
    for server_id in ids {
        let state = Arc::clone(state);
        tasks.spawn(async move {
            if let Ok(_guard) = state.connection_guard(server_id).await {
                let _ = connect(&state, server_id).await;
            }
        });
    }
    while tasks.join_next().await.is_some() {}
}

pub async fn disconnect_all(state: &AppState) {
    let mut clients = std::mem::take(&mut *state.clients.lock().await);
    let mut tasks = JoinSet::new();
    for (_, mut holder) in clients.drain() {
        tasks.spawn(async move {
            let _ = holder.close().await;
        });
    }
    let _ = tokio::time::timeout(Duration::from_secs(3), async {
        while tasks.join_next().await.is_some() {}
    })
    .await;
}

pub async fn call_tool(
    state: &AppState,
    server_id: i64,
    tool_name: &str,
    arguments: Option<serde_json::Map<String, serde_json::Value>>,
) -> anyhow::Result<CallToolResult> {
    let (connection_id, peer) = connected_peer(state, server_id).await?;
    let params = rmcp::model::CallToolRequestParams::new(tool_name.to_string())
        .with_arguments(arguments.unwrap_or_default());
    let call = peer.call_tool(params);
    let result = match request_timeout(state).await {
        Some(duration) => tokio::time::timeout(duration, call)
            .await
            .with_context(|| format!("Tool call timed out after {}ms", duration.as_millis()))?,
        None => call.await,
    }
    .context("Tool call failed");

    let result = match result {
        Ok(result) => result,
        Err(error) => {
            if should_mark_runtime_disconnected(&error) {
                mark_disconnected(state, server_id, connection_id, format!("{error:#}")).await;
            }
            return Err(error);
        }
    };

    let content = result
        .content
        .iter()
        .map(serde_json::to_value)
        .collect::<Result<_, _>>()?;
    Ok(CallToolResult {
        content,
        is_error: result.is_error,
    })
}

async fn request_timeout(state: &AppState) -> Option<Duration> {
    let settings = state.settings.read().await;
    settings
        .request_timeout_enabled
        .then(|| Duration::from_millis(settings.request_timeout_ms))
}

async fn connected_peer(
    state: &AppState,
    server_id: i64,
) -> anyhow::Result<(Uuid, Peer<RoleClient>)> {
    let clients = state.clients.lock().await;
    let holder = clients
        .get(&server_id)
        .ok_or_else(|| anyhow::anyhow!("MCP server {server_id} is not connected"))?;
    let client = holder
        .client
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("MCP server {server_id} client is unavailable"))?;
    Ok((holder.connection_id, client.peer().clone()))
}

fn save_capabilities(
    state: &AppState,
    server_id: i64,
    discovered: &DiscoveryResult,
) -> anyhow::Result<()> {
    let mut db = state
        .db
        .lock()
        .map_err(|_| anyhow::anyhow!("Failed to lock database"))?;
    let tx = db.transaction()?;
    mcp_capability::replace_server_capabilities(
        &tx,
        server_id,
        &discovered.tools,
        &discovered.prompts,
        &discovered.resources,
        &discovered.resource_templates,
    )?;
    tx.commit()?;
    Ok(())
}

fn spawn_runtime_monitor(
    state: Weak<AppState>,
    server_id: i64,
    connection_id: Uuid,
    peer: Peer<RoleClient>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            if peer.is_transport_closed() {
                if let Some(state) = state.upgrade() {
                    mark_disconnected(&state, server_id, connection_id, "Transport closed".into())
                        .await;
                }
                break;
            }
        }
    })
}

fn should_mark_runtime_disconnected(error: &anyhow::Error) -> bool {
    let message = format!("{error:#}").to_ascii_lowercase();
    message.contains("transport closed")
        || message.contains("connection closed")
        || message.contains("channel closed")
        || message.contains("broken pipe")
        || message.contains("pipe has been ended")
        || message.contains("pipe is being closed")
}

async fn mark_disconnected(state: &AppState, server_id: i64, connection_id: Uuid, error: String) {
    let mut clients = state.clients.lock().await;
    if clients
        .get(&server_id)
        .is_some_and(|holder| holder.connection_id == connection_id)
    {
        clients.remove(&server_id);
        runtime_state::update_runtime(state, server_id, |runtime| {
            runtime.connected = false;
            runtime.connecting = false;
            runtime.error = Some(error);
            runtime.discovered_at = None;
        });
    }
}
