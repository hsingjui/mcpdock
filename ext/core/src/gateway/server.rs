use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use anyhow::Context;
use axum::{
    extract::{Path, Request},
    http::{header, StatusCode},
    middleware::{self, Next},
    response::IntoResponse,
    routing::any,
    Router,
};
use nsh_core::element::JsObject;
use rmcp::transport::streamable_http_server::{
    session::local::LocalSessionManager, StreamableHttpServerConfig, StreamableHttpService,
};
use tokio::sync::RwLock;
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use tower_http::cors::CorsLayer;

use crate::db::mcp_group;
use crate::gateway::handler::{GlobalHandler, GroupHandler};
use crate::state::AppState;

type GroupService = StreamableHttpService<GroupHandler, LocalSessionManager>;

struct DynamicGroupEntry {
    cancel_token: CancellationToken,
    service: GroupService,
}

struct DynamicGroupRouter {
    state: Arc<AppState>,
    config: StreamableHttpServerConfig,
    shutdown_token: CancellationToken,
    services: RwLock<HashMap<String, DynamicGroupEntry>>,
}

impl DynamicGroupRouter {
    fn new(
        state: Arc<AppState>,
        config: StreamableHttpServerConfig,
        shutdown_token: CancellationToken,
    ) -> Self {
        Self {
            state,
            config,
            shutdown_token,
            services: RwLock::new(HashMap::new()),
        }
    }

    fn group_exists(&self, group_name: &str) -> bool {
        let Ok(db) = self.state.db.lock() else {
            return false;
        };
        mcp_group::list(&db).is_ok_and(|groups| groups.iter().any(|group| group.name == group_name))
    }

    async fn get_or_create(&self, group_name: &str) -> Option<GroupService> {
        if !self.group_exists(group_name) {
            self.invalidate(group_name).await;
            return None;
        }

        if let Some(entry) = self.services.read().await.get(group_name) {
            return Some(entry.service.clone());
        }

        let mut services = self.services.write().await;
        if let Some(entry) = services.get(group_name) {
            return Some(entry.service.clone());
        }

        let cancel_token = self.shutdown_token.child_token();
        let group_state = Arc::clone(&self.state);
        let owned_name = group_name.to_string();
        let service: GroupService = StreamableHttpService::new(
            move || {
                Ok(GroupHandler {
                    state: Arc::clone(&group_state),
                    group_name: owned_name.clone(),
                })
            },
            Arc::new(LocalSessionManager::default()),
            self.config
                .clone()
                .with_cancellation_token(cancel_token.clone()),
        );
        services.insert(
            group_name.to_string(),
            DynamicGroupEntry {
                cancel_token,
                service: service.clone(),
            },
        );
        Some(service)
    }

    async fn invalidate(&self, group_name: &str) {
        let removed = self.services.write().await.remove(group_name);
        if let Some(entry) = removed {
            entry.cancel_token.cancel();
        }
    }
}

/// State for the running gateway server.
pub struct GatewayState {
    shutdown_token: CancellationToken,
    server_handle: JoinHandle<()>,
    group_router: Arc<DynamicGroupRouter>,
}

impl GatewayState {
    pub async fn invalidate_group(&self, group_name: &str) {
        self.group_router.invalidate(group_name).await;
    }

    pub async fn stop(mut self) {
        self.shutdown_token.cancel();
        if tokio::time::timeout(Duration::from_secs(3), &mut self.server_handle)
            .await
            .is_err()
        {
            self.server_handle.abort();
            let _ = (&mut self.server_handle).await;
        }
    }
}

impl Drop for GatewayState {
    fn drop(&mut self) {
        self.shutdown_token.cancel();
        self.server_handle.abort();
    }
}

/// Gateway status returned to the frontend.
#[derive(Debug, Clone, Default, JsObject)]
pub struct GatewayStatus {
    pub running: bool,
    pub port: Option<u16>,
    pub error: Option<String>,
}

/// Probe for an available TCP port starting after `preferred`.
pub fn find_available_port(preferred: u16) -> anyhow::Result<u16> {
    let start = if preferred >= 65500 {
        3100
    } else {
        preferred.saturating_add(1)
    };
    for candidate in start..=start.saturating_add(100) {
        if candidate == 0 {
            continue;
        }
        let addr = SocketAddr::from(([0, 0, 0, 0], candidate));
        if std::net::TcpListener::bind(addr).is_ok() {
            return Ok(candidate);
        }
    }
    let listener = std::net::TcpListener::bind(SocketAddr::from(([0, 0, 0, 0], 0)))
        .context("Failed to find an available local port")?;
    Ok(listener.local_addr()?.port())
}

/// Start the gateway server. Returns GatewayState on success.
pub async fn start_gateway(state: &Arc<AppState>) -> anyhow::Result<(GatewayState, GatewayStatus)> {
    let port = state.settings.read().await.port;
    let cancellation_token = CancellationToken::new();

    let mut router = Router::new();

    let config = StreamableHttpServerConfig::default()
        .with_sse_keep_alive(None)
        .with_legacy_session_mode(true)
        .with_json_response(true)
        .with_max_request_body_bytes(10 * 1024 * 1024)
        .with_allowed_origins([
            "http://localhost:*",
            "http://127.0.0.1:*",
            "http://[::1]:*",
            "https://localhost:*",
            "https://127.0.0.1:*",
            "https://[::1]:*",
        ]);
    let global_state = Arc::clone(state);
    let global_service: StreamableHttpService<GlobalHandler, LocalSessionManager> =
        StreamableHttpService::new(
            move || {
                Ok(GlobalHandler {
                    state: Arc::clone(&global_state),
                })
            },
            Arc::new(LocalSessionManager::default()),
            config
                .clone()
                .with_cancellation_token(cancellation_token.child_token()),
        );
    // Register both /mcp and /mcp/ so clients that normalize base URLs with
    // a trailing slash can still reach the global endpoint, while group routes
    // under /mcp/{group} are resolved dynamically without restarting the gateway.
    router = router.route_service("/mcp", global_service.clone());
    router = router.route_service("/mcp/", global_service);

    let group_router = Arc::new(DynamicGroupRouter::new(
        Arc::clone(state),
        config,
        cancellation_token.child_token(),
    ));

    let group_handler_exact = Arc::clone(&group_router);
    let group_handler_slash = Arc::clone(&group_router);
    router = router
        .route(
            "/mcp/{group}",
            any(move |Path(group): Path<String>, req: Request| {
                let group_router = Arc::clone(&group_handler_exact);
                async move {
                    match group_router.get_or_create(&group).await {
                        Some(service) => service.handle(req).await.into_response(),
                        None => StatusCode::NOT_FOUND.into_response(),
                    }
                }
            }),
        )
        .route(
            "/mcp/{group}/",
            any(move |Path(group): Path<String>, req: Request| {
                let group_router = Arc::clone(&group_handler_slash);
                async move {
                    match group_router.get_or_create(&group).await {
                        Some(service) => service.handle(req).await.into_response(),
                        None => StatusCode::NOT_FOUND.into_response(),
                    }
                }
            }),
        );

    // Auth middleware reads live settings so toggling auth or rotating the token
    // takes effect immediately without interrupting unrelated connections.
    let auth_state = Arc::clone(state);
    let router = router
        .layer(middleware::from_fn(
            move |req: axum::http::Request<axum::body::Body>, next: Next| {
                let auth_state = Arc::clone(&auth_state);
                async move {
                    let (auth_enabled, auth_token) = {
                        let settings = auth_state.settings.read().await;
                        (settings.auth_enabled, settings.auth_token.clone())
                    };
                    if !auth_enabled {
                        return next.run(req).await;
                    }
                    let auth_header = req
                        .headers()
                        .get(header::AUTHORIZATION)
                        .and_then(|v| v.to_str().ok())
                        .and_then(|v| v.strip_prefix("Bearer "));
                    match auth_header {
                        Some(token) if token == auth_token => next.run(req).await,
                        _ => StatusCode::UNAUTHORIZED.into_response(),
                    }
                }
            },
        ))
        .layer(CorsLayer::permissive());

    let addr = SocketAddr::from(([0, 0, 0, 0], port));

    // Set SO_REUSEADDR so we can re-bind quickly after restart (avoids TIME_WAIT issues)
    let socket = tokio::net::TcpSocket::new_v4().context("Failed to create socket")?;
    socket
        .set_reuseaddr(true)
        .context("Failed to set SO_REUSEADDR")?;
    socket
        .bind(addr)
        .with_context(|| format!("Failed to bind port {port}"))?;

    let tcp_listener = socket
        .listen(1024)
        .with_context(|| format!("Failed to listen on port {port}"))?;

    let actual_port = tcp_listener
        .local_addr()
        .context("Failed to get local address")?
        .port();

    let status = GatewayStatus {
        running: true,
        port: Some(actual_port),
        error: None,
    };
    state.set_gateway_status(status.clone());
    let state = Arc::clone(state);
    let ct = cancellation_token.clone();
    let server_handle = tokio::spawn(async move {
        let result = axum::serve(tcp_listener, router)
            .with_graceful_shutdown(async move { ct.cancelled().await })
            .await;
        if let Err(e) = result {
            eprintln!("Gateway server error: {e}");
            state.set_gateway_status(GatewayStatus {
                error: Some(format!("Gateway server error: {e}")),
                ..GatewayStatus::default()
            });
        }
    });

    Ok((
        GatewayState {
            shutdown_token: cancellation_token,
            server_handle,
            group_router,
        },
        status,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn find_available_port_returns_usable_port() {
        let port = find_available_port(41_000).expect("should find an available port");
        assert!(port > 0);
        assert_ne!(port, 41_000);
    }
}
