use std::time::Duration;

use anyhow::Context;
use nsh_core::element::JsObject;
use rmcp::service::RunningService;
use rmcp::RoleClient;
use tokio::task::JoinHandle;
use uuid::Uuid;

#[derive(Debug, Clone, JsObject)]
pub struct McpServerRuntime {
    pub server_id: i64,
    pub connected: bool,
    pub connecting: bool,
    pub error: Option<String>,
    pub discovered_at: Option<i64>,
    pub capability_revision: u32,
}

impl McpServerRuntime {
    pub const fn new(server_id: i64) -> Self {
        Self {
            server_id,
            connected: false,
            connecting: false,
            error: None,
            discovered_at: None,
            capability_revision: 0,
        }
    }
}

pub struct DiscoveryResult {
    pub tools: Vec<serde_json::Value>,
    pub resources: Vec<serde_json::Value>,
    pub resource_templates: Vec<serde_json::Value>,
    pub prompts: Vec<serde_json::Value>,
}

pub struct McpClientHolder {
    pub connection_id: Uuid,
    pub client: Option<RunningService<RoleClient, ()>>,
    pub keep_alive_handle: Option<JoinHandle<()>>,
    pub monitor_handle: Option<JoinHandle<()>>,
}

impl McpClientHolder {
    pub const fn new(client: RunningService<RoleClient, ()>, connection_id: Uuid) -> Self {
        Self {
            connection_id,
            client: Some(client),
            keep_alive_handle: None,
            monitor_handle: None,
        }
    }

    pub fn abort_background_tasks(&mut self) {
        if let Some(handle) = self.keep_alive_handle.take() {
            handle.abort();
        }
        if let Some(handle) = self.monitor_handle.take() {
            handle.abort();
        }
    }

    pub async fn close(&mut self) -> anyhow::Result<()> {
        self.abort_background_tasks();
        if let Some(client) = self.client.as_mut() {
            client
                .close_with_timeout(Duration::from_secs(3))
                .await
                .context("Failed to close MCP client")?;
        }
        self.client = None;
        Ok(())
    }
}

impl Drop for McpClientHolder {
    fn drop(&mut self) {
        self.abort_background_tasks();
    }
}
