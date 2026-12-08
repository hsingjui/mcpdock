use std::collections::HashMap;
use std::sync::{Arc, Mutex, Weak};

use nsh_core::element::JsObject;
use rusqlite::Connection;
use tokio::sync::{watch, Mutex as AsyncMutex, OwnedMutexGuard, RwLock};
use tokio_util::sync::CancellationToken;

use crate::db::app_settings::AppSettings;
use crate::gateway::server::GatewayStatus;
use crate::mcp::runtime::{McpClientHolder, McpServerRuntime};

#[derive(Clone, Default, JsObject)]
pub struct RuntimeSnapshot {
    pub revision: u32,
    pub gateway: GatewayStatus,
    pub servers: Vec<McpServerRuntime>,
}

pub struct AppState {
    pub db: Mutex<Connection>,
    pub clients: AsyncMutex<HashMap<i64, McpClientHolder>>,
    connections: Mutex<HashMap<i64, Weak<AsyncMutex<()>>>>,
    pub settings: RwLock<AppSettings>,
    pub shutdown: CancellationToken,
    pub snapshot: watch::Sender<RuntimeSnapshot>,
}

impl AppState {
    pub fn new(db: Mutex<Connection>, settings: AppSettings) -> Self {
        Self {
            db,
            clients: AsyncMutex::default(),
            connections: Mutex::default(),
            settings: RwLock::new(settings),
            shutdown: CancellationToken::new(),
            snapshot: watch::Sender::new(RuntimeSnapshot::default()),
        }
    }

    pub fn with_db<T>(
        &self,
        operation: impl FnOnce(&Connection) -> anyhow::Result<T>,
    ) -> Result<T, String> {
        let db = self.db.lock().map_err(|_| "Failed to lock database")?;
        operation(&db).map_err(|error| format!("{error:#}"))
    }

    pub async fn connection_guard(&self, server_id: i64) -> Result<OwnedMutexGuard<()>, String> {
        let lock = {
            let mut locks = self
                .connections
                .lock()
                .map_err(|_| "Failed to lock connection operations")?;
            locks.retain(|_, lock| lock.strong_count() != 0);
            let entry = locks.entry(server_id).or_default();
            entry.upgrade().unwrap_or_else(|| {
                let lock = Arc::new(AsyncMutex::new(()));
                *entry = Arc::downgrade(&lock);
                lock
            })
        };
        Ok(lock.lock_owned().await)
    }

    pub fn set_gateway_status(&self, gateway: GatewayStatus) {
        self.snapshot.send_modify(|snapshot| {
            snapshot.revision = snapshot.revision.wrapping_add(1);
            snapshot.gateway = gateway;
        });
    }

    pub fn remove_runtime(&self, server_id: i64) {
        self.snapshot.send_modify(|snapshot| {
            snapshot.revision = snapshot.revision.wrapping_add(1);
            snapshot
                .servers
                .retain(|runtime| runtime.server_id != server_id);
        });
    }
}
