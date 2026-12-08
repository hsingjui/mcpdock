use std::fs;

use nsh_core::element::JsObject;
use serde::{Deserialize, Serialize};

use crate::db::{app_settings, mcp_group, mcp_server};
use crate::state::AppState;

// ── Export structures ──

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerExport {
    pub name: String,
    pub enabled: bool,
    pub transport_type: String,
    pub command: Option<String>,
    pub args: String,
    pub env: String,
    pub url: Option<String>,
    pub headers: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupServerExport {
    pub server_name: String,
    pub tools: Option<Vec<String>>,
    pub prompts: Option<Vec<String>>,
    pub resources: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupConfigExport {
    pub servers: Vec<GroupServerExport>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupExport {
    pub name: String,
    pub config: GroupConfigExport,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPayload {
    pub version: u32,
    pub exported_at: String,
    pub mcp_servers: Vec<McpServerExport>,
    pub groups: Vec<GroupExport>,
    pub settings: app_settings::AppSettings,
}

// ── Import structures ──

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerImport {
    pub name: String,
    pub enabled: Option<bool>,
    pub transport_type: String,
    pub command: Option<String>,
    pub args: Option<String>,
    pub env: Option<String>,
    pub url: Option<String>,
    pub headers: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupServerImport {
    pub server_name: String,
    pub tools: Option<Vec<String>>,
    pub prompts: Option<Vec<String>>,
    pub resources: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupConfigImport {
    pub servers: Vec<GroupServerImport>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupImport {
    pub name: String,
    pub config: GroupConfigImport,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPayload {
    pub version: u32,
    #[serde(default)]
    pub mcp_servers: Vec<McpServerImport>,
    #[serde(default)]
    pub groups: Vec<GroupImport>,
    #[serde(default)]
    pub settings: Option<app_settings::AppSettings>,
}

// ── Result structures ──

#[derive(Debug, JsObject)]
pub struct ImportCounts {
    pub imported: usize,
    pub skipped: usize,
}

#[derive(Debug, JsObject)]
pub struct ImportResult {
    pub servers: ImportCounts,
    pub groups: ImportCounts,
    pub settings_updated: bool,
}

pub fn export_all_data(state: &AppState, path: String) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Failed to lock database".to_string())?;

    let servers = mcp_server::list(&db).map_err(|e| e.to_string())?;
    let groups = mcp_group::list(&db).map_err(|e| e.to_string())?;
    let settings = app_settings::get_all(&db);
    drop(db);

    // Build an id→name lookup for resolving group server references
    let id_to_name: std::collections::HashMap<i64, String> =
        servers.iter().map(|s| (s.id, s.name.clone())).collect();

    let mcp_servers_export: Vec<McpServerExport> = servers
        .iter()
        .map(|s| McpServerExport {
            name: s.name.clone(),
            enabled: s.enabled,
            transport_type: s.transport_type.clone(),
            command: s.command.clone(),
            args: s.args.clone(),
            env: s.env.clone(),
            url: s.url.clone(),
            headers: s.headers.clone(),
        })
        .collect();

    let groups_export: Vec<GroupExport> = groups
        .iter()
        .map(|g| {
            let servers_out: Vec<GroupServerExport> = g
                .config
                .servers
                .iter()
                .map(|s| {
                    let server_name = id_to_name
                        .get(&s.server_id)
                        .cloned()
                        .unwrap_or_else(|| format!("unknown_{}", s.server_id));
                    GroupServerExport {
                        server_name,
                        tools: s.tools.clone(),
                        prompts: s.prompts.clone(),
                        resources: s.resources.clone(),
                    }
                })
                .collect();
            GroupExport {
                name: g.name.clone(),
                config: GroupConfigExport {
                    servers: servers_out,
                },
            }
        })
        .collect();

    let payload = ExportPayload {
        version: 1,
        exported_at: chrono::Utc::now().to_rfc3339(),
        mcp_servers: mcp_servers_export,
        groups: groups_export,
        settings,
    };

    let json = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
    if let Some(parent) = std::path::Path::new(&path).parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
    }
    fs::write(&path, json).map_err(|e| e.to_string())?;

    Ok(())
}

pub fn import_all_data(
    state: &AppState,
    path: String,
) -> Result<(ImportResult, Option<app_settings::AppSettings>, Vec<i64>), String> {
    let json = fs::read_to_string(&path).map_err(|e| format!("Failed to read file: {e}"))?;

    let payload: ImportPayload =
        serde_json::from_str(&json).map_err(|e| format!("Failed to parse JSON: {e}"))?;

    if payload.version != 1 {
        return Err(format!(
            "Unsupported version: {}, only version 1 is supported",
            payload.version
        ));
    }

    // ── Synchronous DB work inside a block with transaction ──
    let (result, new_settings, imported_enabled_server_ids) = {
        let mut db = state
            .db
            .lock()
            .map_err(|_| "Failed to lock database".to_string())?;
        let tx = db
            .transaction()
            .map_err(|e| format!("Failed to start transaction: {e}"))?;

        // 1. Import MCP servers (skip if name conflict)
        let mut servers_imported: usize = 0;
        let mut servers_skipped: usize = 0;
        let mut imported_enabled_server_ids = Vec::new();
        let mut name_to_id: std::collections::HashMap<String, i64> =
            std::collections::HashMap::new();

        let existing = mcp_server::list(&tx).map_err(|e| e.to_string())?;
        let mut existing_names: std::collections::HashSet<String> =
            existing.iter().map(|s| s.name.clone()).collect();
        for s in &existing {
            name_to_id.insert(s.name.clone(), s.id);
        }

        for srv in &payload.mcp_servers {
            if existing_names.contains(&srv.name) {
                servers_skipped += 1;
                continue;
            }

            let input = mcp_server::McpServerInput {
                name: srv.name.clone(),
                enabled: srv.enabled,
                transport_type: srv.transport_type.clone(),
                command: srv.command.clone(),
                args: srv.args.clone(),
                env: srv.env.clone(),
                url: srv.url.clone(),
                headers: srv.headers.clone(),
            };

            let row = mcp_server::create(&tx, &input)
                .map_err(|e| format!("Failed to import server '{}': {e}", srv.name))?;
            if row.enabled {
                imported_enabled_server_ids.push(row.id);
            }
            name_to_id.insert(srv.name.clone(), row.id);
            existing_names.insert(srv.name.clone());
            servers_imported += 1;
        }

        // 2. Import groups (skip if name conflict, map serverName→serverId)
        let mut groups_imported: usize = 0;
        let mut groups_skipped: usize = 0;

        let existing_groups = mcp_group::list(&tx).map_err(|e| e.to_string())?;
        let mut existing_group_names: std::collections::HashSet<String> =
            existing_groups.iter().map(|g| g.name.clone()).collect();

        for grp in &payload.groups {
            if existing_group_names.contains(&grp.name) {
                groups_skipped += 1;
                continue;
            }

            let server_selections: Vec<mcp_group::McpGroupServerSelection> = grp
                .config
                .servers
                .iter()
                .filter_map(|s| {
                    let server_id = name_to_id.get(&s.server_name)?;
                    Some(mcp_group::McpGroupServerSelection {
                        server_id: *server_id,
                        name: s.server_name.clone(),
                        tools: s.tools.clone(),
                        prompts: s.prompts.clone(),
                        resources: s.resources.clone(),
                    })
                })
                .collect();

            let input = mcp_group::McpGroupInput {
                name: grp.name.clone(),
                config: mcp_group::McpGroupConfig {
                    servers: server_selections,
                },
            };

            mcp_group::create(&tx, &input)
                .map_err(|e| format!("Failed to import group '{}': {e}", grp.name))?;
            existing_group_names.insert(grp.name.clone());
            groups_imported += 1;
        }

        // 3. Import settings (overwrite)
        let new_settings = if let Some(settings) = &payload.settings {
            let updated = app_settings::update_all(&tx, settings)
                .map_err(|e| format!("Failed to import settings: {e}"))?;
            Some(updated)
        } else {
            None
        };
        let settings_updated = new_settings.is_some();

        tx.commit()
            .map_err(|e| format!("Failed to commit transaction: {e}"))?;

        let result = ImportResult {
            servers: ImportCounts {
                imported: servers_imported,
                skipped: servers_skipped,
            },
            groups: ImportCounts {
                imported: groups_imported,
                skipped: groups_skipped,
            },
            settings_updated,
        };

        (result, new_settings, imported_enabled_server_ids)
    };

    Ok((result, new_settings, imported_enabled_server_ids))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{self, mcp_server};

    #[test]
    fn import_resolves_groups_referencing_existing_servers_and_export_creates_parent() {
        let tmp = std::env::temp_dir().join(format!("mcpdock-test-{}", uuid::Uuid::new_v4()));
        let db = db::init_db(&tmp).unwrap();
        let state = AppState::new(db, app_settings::AppSettings::default());

        let existing = state
            .with_db(|conn| {
                mcp_server::create(
                    conn,
                    &mcp_server::McpServerInput {
                        name: "github".to_string(),
                        enabled: Some(false),
                        transport_type: "stdio".to_string(),
                        command: Some("npx".to_string()),
                        args: Some("[]".to_string()),
                        env: Some("{}".to_string()),
                        url: None,
                        headers: Some("{}".to_string()),
                    },
                )
            })
            .unwrap();

        let backup_path = tmp.join("nested").join("backup.json");
        export_all_data(&state, backup_path.to_string_lossy().into_owned()).unwrap();
        assert!(backup_path.is_file());

        let group_only_path = tmp.join("group-only.json");
        let group_only_json = r#"{
            "version": 1,
            "mcpServers": [],
            "groups": [
                {
                    "name": "work",
                    "config": {
                        "servers": [
                            { "serverName": "github", "tools": ["create_issue"] }
                        ]
                    }
                }
            ]
        }"#;
        fs::write(&group_only_path, group_only_json).unwrap();

        let (res, _, _) =
            import_all_data(&state, group_only_path.to_string_lossy().into_owned()).unwrap();
        assert_eq!(res.groups.imported, 1);

        let groups = state.with_db(mcp_group::list).unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].config.servers.len(), 1);
        assert_eq!(groups[0].config.servers[0].server_id, existing.id);
        assert_eq!(groups[0].config.servers[0].name, "github");

        let _ = fs::remove_dir_all(&tmp);
    }
}
