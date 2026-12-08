import type { McpServerInput } from 'core';

import type { TransportType } from './types';

export interface ParsedImportedGroupServer {
  name: string;
  tools: string[] | null;
  prompts: string[] | null;
  resources: string[] | null;
}

export interface ParsedImportedGroup {
  name: string;
  servers: ParsedImportedGroupServer[];
}

export interface ParsedImportBundle {
  servers: Array<{ name: string; input?: McpServerInput; error?: string }>;
  groups: ParsedImportedGroup[];
}

function normalizeArgsValue(raw: unknown): string {
  if (Array.isArray(raw)) {
    return JSON.stringify(raw.map((item) => String(item)));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return '[]';
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return trimmed;
    } catch {
      // fall through
    }
    return JSON.stringify(trimmed.split(/\s+/).filter(Boolean));
  }
  return '[]';
}

function parseSingleServer(name: string, def: Record<string, unknown>): McpServerInput {
  const type = typeof def.type === 'string' ? def.type.toLowerCase().trim() : '';
  const hasCommand = typeof def.command === 'string' && def.command.trim() !== '';
  const hasUrl = typeof def.url === 'string' && def.url.trim() !== '';

  let transportType: TransportType;
  if (
    type === 'streamable-http' ||
    type === 'streamable_http' ||
    type === 'sse' ||
    type === 'http'
  ) {
    transportType = 'streamable_http';
  } else if (hasCommand) {
    transportType = 'stdio';
  } else if (hasUrl) {
    transportType = 'streamable_http';
  } else {
    throw new Error('缺少 command 或 url，无法确定传输协议');
  }

  const enabled = typeof def.enabled === 'boolean' ? def.enabled : true;

  if (transportType === 'stdio') {
    const command = typeof def.command === 'string' ? def.command.trim() : '';
    if (!command) throw new Error('STDIO 服务缺少 command');
    const env =
      def.env && typeof def.env === 'object' && !Array.isArray(def.env)
        ? JSON.stringify(def.env)
        : '{}';
    return {
      name: name.trim(),
      enabled,
      transportType,
      command,
      args: normalizeArgsValue(def.args),
      env,
      url: null,
      headers: '{}',
    };
  }

  const url = typeof def.url === 'string' ? def.url.trim() : '';
  if (!url) throw new Error('HTTP 服务缺少 url');
  const headers =
    def.headers && typeof def.headers === 'object' && !Array.isArray(def.headers)
      ? JSON.stringify(def.headers)
      : '{}';
  return {
    name: name.trim(),
    enabled,
    transportType,
    command: null,
    args: '[]',
    env: '{}',
    url,
    headers,
  };
}

function mapCapabilityList(val: unknown): string[] | null {
  if (val === 'all' || val === null || val === undefined) return null;
  if (Array.isArray(val)) return val.filter((v): v is string => typeof v === 'string');
  return null;
}

export interface BackupPreview {
  serverCount: number;
  groupCount: number;
  hasSettings: boolean;
  enabledStdioCommands: string[];
}

export type JsonImportKind = 'backup' | 'mcp' | 'invalid';

/**
 * 自动判断一段 JSON 属于「MCPDock 完整备份 (version: 1)」还是「标准 MCP / MCPHub 配置」
 */
export function detectJsonImportKind(jsonText: string): JsonImportKind {
  const trimmed = jsonText.trim();
  if (!trimmed.startsWith('{')) return 'invalid';
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'invalid';
    const root = parsed as Record<string, unknown>;
    if (
      typeof root.version === 'number' &&
      (Array.isArray(root.mcpServers) || 'settings' in root || 'exportedAt' in root)
    ) {
      return 'backup';
    }
    parseMcpImportJson(trimmed);
    return 'mcp';
  } catch {
    return 'invalid';
  }
}

/**
 * 解析完整备份 JSON 的风险与内容预览，用于导入前二次确认
 */
export function previewBackupJson(jsonText: string): BackupPreview {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('备份文件不是合法的 JSON 格式');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('备份文件根节点必须是 JSON 对象');
  }
  const root = parsed as Record<string, unknown>;
  if (root.version !== 1) {
    throw new Error(`不支持的备份版本：${String(root.version ?? '未知')}（仅支持 version: 1）`);
  }
  const rawServers = Array.isArray(root.mcpServers) ? root.mcpServers : [];
  const rawGroups = Array.isArray(root.groups) ? root.groups : [];
  const enabledStdioCommands: string[] = [];

  for (const item of rawServers) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    const enabled = s.enabled !== false;
    const transport = typeof s.transportType === 'string' ? s.transportType : '';
    const cmd = typeof s.command === 'string' ? s.command.trim() : '';
    if (enabled && transport === 'stdio' && cmd) {
      enabledStdioCommands.push(`${String(s.name ?? cmd)} (${cmd})`);
    }
  }

  return {
    serverCount: rawServers.length,
    groupCount: rawGroups.length,
    hasSettings: Boolean(root.settings && typeof root.settings === 'object'),
    enabledStdioCommands,
  };
}

export function tryParseMcpPreview(jsonText: string): ParsedImportBundle | null {
  const trimmed = jsonText.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    return parseMcpImportJson(trimmed);
  } catch {
    return null;
  }
}

/**
 * 解析标准 Claude / Cursor `mcpServers` JSON、直接 server map 或 MCPHub（含 groups）格式
 */
export function parseMcpImportJson(jsonText: string): ParsedImportBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('JSON 格式无效，请检查括号、逗号与引号');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON 根节点必须是一个对象');
  }

  const root = parsed as Record<string, unknown>;
  const hasMcpServers =
    'mcpServers' in root &&
    root.mcpServers !== null &&
    typeof root.mcpServers === 'object' &&
    !Array.isArray(root.mcpServers);
  const hasGroups = Array.isArray(root.groups);

  const serversMap: Record<string, unknown> = hasMcpServers
    ? (root.mcpServers as Record<string, unknown>)
    : hasGroups
      ? {}
      : root;

  const servers: ParsedImportBundle['servers'] = [];
  for (const [rawName, def] of Object.entries(serversMap)) {
    const name = rawName.trim();
    if (!name) continue;
    if (!def || typeof def !== 'object' || Array.isArray(def)) {
      servers.push({ name, error: '配置项不是有效对象' });
      continue;
    }
    try {
      const input = parseSingleServer(name, def as Record<string, unknown>);
      servers.push({ name, input });
    } catch (err) {
      servers.push({
        name,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const groups: ParsedImportedGroup[] = [];
  if (hasGroups) {
    for (const item of root.groups as unknown[]) {
      if (!item || typeof item !== 'object') continue;
      const g = item as Record<string, unknown>;
      const groupName = typeof g.name === 'string' ? g.name.trim() : '';
      if (!groupName) continue;
      const rawServers = Array.isArray(g.servers) ? g.servers : [];
      const selections: ParsedImportedGroupServer[] = [];
      for (const sItem of rawServers) {
        if (!sItem || typeof sItem !== 'object') continue;
        const s = sItem as Record<string, unknown>;
        const sName = typeof s.name === 'string' ? s.name.trim() : '';
        if (!sName) continue;
        selections.push({
          name: sName,
          tools: mapCapabilityList(s.tools),
          prompts: mapCapabilityList(s.prompts),
          resources: mapCapabilityList(s.resources),
        });
      }
      groups.push({ name: groupName, servers: selections });
    }
  }

  if (servers.length === 0 && groups.length === 0) {
    throw new Error('未在 JSON 中找到可导入的服务或分组');
  }

  return { servers, groups };
}
