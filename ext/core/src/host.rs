#![allow(
    clippy::future_not_send,
    reason = "nsh class futures run on the UI thread; only native work is spawned on Tokio"
)]

use std::future::Future;
use std::sync::{Arc, Mutex, OnceLock, Weak};

use nsh_core::{prelude::*, JsonValue};
use tokio::runtime::Runtime;
use tokio::sync::Mutex as AsyncMutex;

use crate::db::app_settings::{self, AppSettings};
use crate::db::mcp_capability::{self, McpCapability};
use crate::db::mcp_group::{self, McpGroup, McpGroupInput};
use crate::db::mcp_server::{self, McpServerInput, McpServerRow};
use crate::gateway::server::{self, GatewayState, GatewayStatus};
use crate::mcp::{manager, runtime::McpServerRuntime};
use crate::services::import_export::{self, ImportResult};
use crate::services::mcp::{self, CallToolResult};
use crate::state::{AppState, RuntimeSnapshot};

struct Host {
    state: Arc<AppState>,
    // Also serializes settings and group changes with gateway restarts.
    gateway: AsyncMutex<Option<GatewayState>>,
}

impl Host {
    async fn restart_gateway(&self, gateway: &mut Option<GatewayState>) -> GatewayStatus {
        if let Some(previous) = gateway.take() {
            previous.stop().await;
        }
        let error = if self.state.shutdown.is_cancelled() {
            None
        } else {
            match server::start_gateway(&self.state).await {
                Ok((running, status)) => {
                    *gateway = Some(running);
                    return status;
                }
                Err(error) => Some(format!("{error:#}")),
            }
        };
        let status = GatewayStatus {
            error,
            ..GatewayStatus::default()
        };
        self.state.set_gateway_status(status.clone());
        status
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        self.state.shutdown.cancel();
    }
}

fn executor() -> Result<&'static Runtime, String> {
    static EXECUTOR: OnceLock<Result<Runtime, String>> = OnceLock::new();
    EXECUTOR
        .get_or_init(|| Runtime::new().map_err(|error| error.to_string()))
        .as_ref()
        .map_err(Clone::clone)
}

/// Application-scoped backend. Keep an instance alive while the desktop app is in the tray.
#[class]
pub struct McpDock {
    host: Arc<Host>,
    executor: &'static Runtime,
}

impl McpDock {
    async fn run<T, F>(
        this: Instance<Self>,
        operation: impl FnOnce(Arc<Host>) -> F,
    ) -> Result<T, String>
    where
        T: Send + 'static,
        F: Future<Output = Result<T, String>> + Send + 'static,
    {
        let (host, executor) = this.with(|app| (Arc::clone(&app.host), app.executor));
        if host.state.shutdown.is_cancelled() {
            return Err("MCPDock is shutting down".into());
        }
        executor
            .spawn(operation(host))
            .await
            .map_err(|error| error.to_string())?
    }
}

#[class]
impl McpDock {
    pub fn new() -> Result<Self, String> {
        static CURRENT: Mutex<Weak<Host>> = Mutex::new(Weak::new());
        let executor = executor()?;
        let mut current = CURRENT.lock().map_err(|_| "Failed to lock MCPDock host")?;
        if let Some(host) = current.upgrade() {
            return Ok(Self { host, executor });
        }
        let data_dir = dirs::data_dir()
            .ok_or("Failed to resolve data directory")?
            .join(if cfg!(debug_assertions) {
                "com.hsingjui.mcpdock.nsh.dev"
            } else {
                "com.hsingjui.mcpdock.nsh"
            });
        let db = crate::db::init_db(&data_dir).map_err(|error| format!("{error:#}"))?;
        let settings = {
            let db = db.lock().map_err(|_| "Failed to lock database")?;
            app_settings::ensure_defaults(&db).map_err(|error| format!("{error:#}"))?;
            app_settings::get_all(&db)
        };
        let host = Arc::new(Host {
            state: Arc::new(AppState::new(db, settings)),
            gateway: AsyncMutex::default(),
        });
        *current = Arc::downgrade(&host);
        let startup = Arc::downgrade(&host);
        executor.spawn(async move {
            let state = {
                let Some(host) = startup.upgrade() else {
                    return;
                };
                let mut gateway = host.gateway.lock().await;
                host.restart_gateway(&mut gateway).await;
                Arc::clone(&host.state)
            };
            if let Err(error) = manager::connect_enabled_servers(&state).await {
                eprintln!("Failed to load enabled MCP servers: {error:#}");
            }
        });
        Ok(Self { host, executor })
    }

    pub fn runtime_snapshot(&self) -> RuntimeSnapshot {
        self.host.state.snapshot.borrow().clone()
    }

    /// Returns the current snapshot immediately if its revision already changed.
    pub async fn wait_for_runtime(
        this: Instance<Self>,
        revision: u32,
    ) -> Result<RuntimeSnapshot, String> {
        let state = this.with(|app| Arc::clone(&app.host.state));
        let mut updates = state.snapshot.subscribe();
        tokio::select! {
            result = updates.wait_for(|snapshot| snapshot.revision != revision) => {
                result.map(|snapshot| snapshot.clone()).map_err(|error| error.to_string())
            },
            () = state.shutdown.cancelled() => Err("MCPDock is shutting down".into()),
        }
    }

    pub async fn shutdown(this: Instance<Self>) -> Result<(), String> {
        let (host, executor) = this.with(|app| (Arc::clone(&app.host), app.executor));
        executor
            .spawn(async move {
                host.state.shutdown.cancel();
                let mut gateway = host.gateway.lock().await;
                tokio::join!(
                    host.restart_gateway(&mut gateway),
                    manager::disconnect_all(&host.state)
                );
            })
            .await
            .map_err(|error| error.to_string())
    }

    pub async fn list_servers(this: Instance<Self>) -> Result<Vec<McpServerRow>, String> {
        Self::run(
            this,
            |host| async move { host.state.with_db(mcp_server::list) },
        )
        .await
    }

    pub async fn create_server(
        this: Instance<Self>,
        input: McpServerInput,
    ) -> Result<McpServerRow, String> {
        Self::run(this, |host| async move {
            host.state.with_db(|db| mcp_server::create(db, &input))
        })
        .await
    }

    pub async fn update_server(
        this: Instance<Self>,
        id: i64,
        input: McpServerInput,
    ) -> Result<McpServerRow, String> {
        Self::run(this, |host| async move {
            mcp::update_server(&host.state, id, input).await
        })
        .await
    }

    pub async fn set_server_enabled(
        this: Instance<Self>,
        id: i64,
        enabled: bool,
    ) -> Result<McpServerRow, String> {
        Self::run(this, |host| async move {
            let row = host
                .state
                .with_db(|db| mcp_server::set_enabled(db, id, enabled))?;
            if enabled {
                let already_connected = host.state.clients.lock().await.contains_key(&id);
                if !already_connected {
                    manager::mark_connecting(&host.state, id);
                    let state = Arc::clone(&host.state);
                    tokio::spawn(async move {
                        if let Ok(_connection) = state.connection_guard(id).await {
                            if !state.clients.lock().await.contains_key(&id) {
                                let _ = manager::connect(&state, id).await;
                            }
                        }
                    });
                }
            } else {
                let _connection = host.state.connection_guard(id).await?;
                let _ = manager::disconnect(&host.state, id).await;
            }
            Ok(row)
        })
        .await
    }

    pub async fn delete_server(this: Instance<Self>, id: i64) -> Result<(), String> {
        Self::run(this, |host| async move {
            let _configuration = host.gateway.lock().await;
            mcp::delete_server(&host.state, id).await
        })
        .await
    }

    pub async fn connect_server(this: Instance<Self>, id: i64) -> Result<McpServerRuntime, String> {
        Self::run(this, |host| async move {
            let _connection = host.state.connection_guard(id).await?;
            manager::connect(&host.state, id)
                .await
                .map_err(|error| format!("{error:#}"))
        })
        .await
    }

    pub async fn disconnect_server(
        this: Instance<Self>,
        id: i64,
    ) -> Result<McpServerRuntime, String> {
        Self::run(this, |host| async move {
            let _connection = host.state.connection_guard(id).await?;
            host.state.with_db(|db| mcp_server::get(db, id))?;
            manager::disconnect(&host.state, id)
                .await
                .map_err(|error| format!("{error:#}"))
        })
        .await
    }

    pub async fn discover_capabilities(
        this: Instance<Self>,
        id: i64,
    ) -> Result<McpServerRuntime, String> {
        Self::run(this, |host| async move {
            manager::refresh(&host.state, id)
                .await
                .map_err(|error| format!("{error:#}"))
        })
        .await
    }

    pub async fn list_capabilities(
        this: Instance<Self>,
        id: Option<i64>,
    ) -> Result<Vec<McpCapability>, String> {
        Self::run(this, |host| async move {
            host.state.with_db(|db| {
                id.map_or_else(
                    || mcp_capability::list_all(db),
                    |id| mcp_capability::list_by_server(db, id),
                )
            })
        })
        .await
    }

    pub async fn call_tool(
        this: Instance<Self>,
        id: i64,
        name: String,
        arguments: Option<JsonValue>,
    ) -> Result<CallToolResult, String> {
        let arguments = match arguments {
            Some(JsonValue::Object(value)) => Some(value),
            Some(_) => return Err("Tool arguments must be an object".into()),
            None => None,
        };
        Self::run(this, |host| async move {
            manager::call_tool(&host.state, id, &name, arguments)
                .await
                .map_err(|error| format!("{error:#}"))
        })
        .await
    }

    pub async fn list_groups(this: Instance<Self>) -> Result<Vec<McpGroup>, String> {
        Self::run(
            this,
            |host| async move { host.state.with_db(mcp_group::list) },
        )
        .await
    }

    pub async fn create_group(
        this: Instance<Self>,
        input: McpGroupInput,
    ) -> Result<McpGroup, String> {
        Self::run(this, |host| async move {
            host.state.with_db(|db| mcp_group::create(db, &input))
        })
        .await
    }

    pub async fn update_group(
        this: Instance<Self>,
        id: String,
        input: McpGroupInput,
    ) -> Result<McpGroup, String> {
        Self::run(this, |host| async move {
            let (old_name, group) = host.state.with_db(|db| {
                let existing_name = mcp_group::list(db)?
                    .into_iter()
                    .find(|item| item.id == id)
                    .map(|item| item.name);
                let updated = mcp_group::update(db, &id, &input)?;
                Ok((existing_name, updated))
            })?;
            if let Some(old_name) = old_name {
                if old_name != group.name {
                    let gateway = host.gateway.lock().await;
                    if let Some(running) = gateway.as_ref() {
                        running.invalidate_group(&old_name).await;
                    }
                }
            }
            Ok(group)
        })
        .await
    }

    pub async fn delete_group(this: Instance<Self>, id: String) -> Result<(), String> {
        Self::run(this, |host| async move {
            let old_name = host.state.with_db(|db| {
                let existing_name = mcp_group::list(db)?
                    .into_iter()
                    .find(|item| item.id == id)
                    .map(|item| item.name);
                mcp_group::delete(db, &id)?;
                Ok(existing_name)
            })?;
            if let Some(old_name) = old_name {
                let gateway = host.gateway.lock().await;
                if let Some(running) = gateway.as_ref() {
                    running.invalidate_group(&old_name).await;
                }
            }
            Ok(())
        })
        .await
    }

    pub async fn settings(this: Instance<Self>) -> Result<AppSettings, String> {
        Self::run(this, |host| async move {
            Ok(host.state.settings.read().await.clone())
        })
        .await
    }

    pub async fn update_settings(
        this: Instance<Self>,
        settings: AppSettings,
    ) -> Result<AppSettings, String> {
        Self::run(this, |host| async move {
            let mut gateway = host.gateway.lock().await;
            let updated = {
                let mut db = host
                    .state
                    .db
                    .lock()
                    .map_err(|_| "Failed to lock database")?;
                let tx = db.transaction().map_err(|error| error.to_string())?;
                let updated =
                    app_settings::update_all(&tx, &settings).map_err(|error| error.to_string())?;
                tx.commit().map_err(|error| error.to_string())?;
                updated
            };
            let previous =
                std::mem::replace(&mut *host.state.settings.write().await, updated.clone());
            let gateway_failed = !host.state.snapshot.borrow().gateway.running;
            if previous.port != updated.port || gateway_failed {
                host.restart_gateway(&mut gateway).await;
            }
            Ok(updated)
        })
        .await
    }

    pub async fn find_available_port(this: Instance<Self>, preferred: u16) -> Result<u16, String> {
        Self::run(this, |_host| async move {
            tokio::task::spawn_blocking(move || server::find_available_port(preferred))
                .await
                .map_err(|error| error.to_string())?
                .map_err(|error| format!("{error:#}"))
        })
        .await
    }

    pub async fn reconnect_enabled_servers(this: Instance<Self>) -> Result<(), String> {
        Self::run(this, |host| async move {
            let state = Arc::clone(&host.state);
            tokio::spawn(async move {
                let _ = manager::connect_enabled_servers(&state).await;
            });
            Ok(())
        })
        .await
    }

    pub async fn restart_gateway(this: Instance<Self>) -> Result<GatewayStatus, String> {
        Self::run(this, |host| async move {
            let mut gateway = host.gateway.lock().await;
            Ok(host.restart_gateway(&mut gateway).await)
        })
        .await
    }

    pub async fn export_backup(this: Instance<Self>, path: String) -> Result<(), String> {
        Self::run(this, |host| async move {
            tokio::task::spawn_blocking(move || import_export::export_all_data(&host.state, path))
                .await
                .map_err(|error| error.to_string())?
        })
        .await
    }

    pub async fn import_backup(this: Instance<Self>, path: String) -> Result<ImportResult, String> {
        Self::run(this, |host| async move {
            let mut gateway = host.gateway.lock().await;
            let state = Arc::clone(&host.state);
            let (result, settings, ids) =
                tokio::task::spawn_blocking(move || import_export::import_all_data(&state, path))
                    .await
                    .map_err(|error| error.to_string())??;
            let mut need_restart = false;
            if let Some(settings) = settings {
                let previous =
                    std::mem::replace(&mut *host.state.settings.write().await, settings.clone());
                if previous.port != settings.port {
                    need_restart = true;
                }
            }
            if need_restart || !host.state.snapshot.borrow().gateway.running {
                host.restart_gateway(&mut gateway).await;
            }
            let state = Arc::clone(&host.state);
            tokio::spawn(async move { manager::connect_servers(&state, ids).await });
            Ok(result)
        })
        .await
    }
}
