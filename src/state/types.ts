import type { AppSettings, McpCapability, McpServerRow, McpServerRuntime } from 'core';
import { platform } from 'os';

export type TransportType = 'stdio' | 'streamable_http';

export type ServerStatus = 'running' | 'connecting' | 'error' | 'disabled' | 'stopped';

export interface ToolParam {
  name: string;
  type: string;
  rawType: string;
  required: boolean;
  description: string;
  enumValues?: string[];
  enumRawValues?: unknown[];
  defaultValue?: unknown;
}

export interface ParsedTool {
  name: string;
  description: string;
  params: ToolParam[];
  rawSchema: unknown;
}

export interface ParsedPrompt {
  name: string;
  description: string;
  arguments: Array<{ name: string; description: string; required: boolean }>;
}

export interface ParsedResource {
  uri: string;
  name: string;
  mimeType: string;
  description: string;
  isTemplate: boolean;
}

export interface ServerView {
  id: number;
  name: string;
  transport: TransportType;
  enabled: boolean;
  status: ServerStatus;
  summary: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  headers: Record<string, string>;
  secretKeys: string[];
  errorMessage?: string;
  discoveredAt?: number | null;
  lastSyncedLabel: string;
  tools: ParsedTool[];
  prompts: ParsedPrompt[];
  resources: ParsedResource[];
  raw: McpServerRow;
}

export const DEFAULT_SETTINGS: AppSettings = {
  port: 3100,
  proxyUrl: '',
  authEnabled: false,
  authToken: '',
  requestTimeoutEnabled: true,
  requestTimeoutMs: 60_000,
  keepAliveEnabled: false,
  keepAliveIntervalMs: 60_000,
  gatewaySeparator: '__',
  locale: 'auto',
  autoStartEnabled: false,
  autoStartHidden: false,
  theme: 'system',
  lowResourceModeEnabled: true,
};

export function formatError(err: unknown): string {
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

export function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => String(item));
  } catch {
    return [];
  }
}

export function parseJsonStringRecord(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v !== undefined && v !== null) {
        out[k] = String(v);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function formatRelativeTime(timestampMs?: number | null): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return '尚未同步';
  const diffSec = Math.floor((Date.now() - timestampMs) / 1000);
  if (diffSec < 15) return '刚刚';
  if (diffSec < 60) return `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function extractToolParams(payload: unknown): ToolParam[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  const schema = obj.inputSchema;
  if (!schema || typeof schema !== 'object') return [];
  const s = schema as Record<string, unknown>;
  const properties =
    s.properties && typeof s.properties === 'object'
      ? (s.properties as Record<string, unknown>)
      : {};
  const required = Array.isArray(s.required)
    ? s.required.filter((item): item is string => typeof item === 'string')
    : [];

  const fields: ToolParam[] = [];
  for (const [key, val] of Object.entries(properties)) {
    if (!val || typeof val !== 'object') continue;
    const prop = val as Record<string, unknown>;
    const rawType = Array.isArray(prop.type)
      ? (prop.type.find((t): t is string => typeof t === 'string' && t !== 'null') ??
        String(prop.type[0] ?? 'string'))
      : typeof prop.type === 'string'
        ? prop.type
        : 'string';
    const enumRawValues = Array.isArray(prop.enum) ? prop.enum : undefined;
    const enumValues = enumRawValues ? enumRawValues.map((v) => String(v)) : undefined;
    fields.push({
      name: key,
      type: enumValues && enumValues.length > 0 ? 'enum' : rawType,
      rawType,
      required: required.includes(key),
      description: typeof prop.description === 'string' ? prop.description : '',
      enumValues,
      enumRawValues,
      defaultValue: prop.default,
    });
  }
  return fields;
}

export function deriveServerStatus(enabled: boolean, runtime?: McpServerRuntime): ServerStatus {
  if (!enabled) return 'disabled';
  if (!runtime) return 'stopped';
  if (runtime.connecting) return 'connecting';
  if (runtime.error) return 'error';
  if (runtime.connected) return 'running';
  return 'stopped';
}

export function buildServerView(
  row: McpServerRow,
  runtime: McpServerRuntime | undefined,
  caps: McpCapability[],
): ServerView {
  const transport: TransportType =
    row.transportType === 'streamable_http' ? 'streamable_http' : 'stdio';
  const args = parseJsonStringArray(row.args);
  const env = parseJsonStringRecord(row.env);
  const headers = parseJsonStringRecord(row.headers);
  const command = row.command ?? '';
  const url = row.url ?? '';
  const summary = transport === 'stdio' ? [command, ...args].filter(Boolean).join(' ') : url;
  const secretKeys = transport === 'stdio' ? Object.keys(env) : Object.keys(headers);
  const status = deriveServerStatus(row.enabled, runtime);

  const tools: ParsedTool[] = [];
  const prompts: ParsedPrompt[] = [];
  const resources: ParsedResource[] = [];

  for (const cap of caps) {
    const payload =
      cap.payload && typeof cap.payload === 'object'
        ? (cap.payload as Record<string, unknown>)
        : {};
    if (cap.type === 'tool') {
      tools.push({
        name: cap.name ?? cap.capabilityKey,
        description: cap.description ?? '',
        params: extractToolParams(payload),
        rawSchema: payload.inputSchema ?? null,
      });
    } else if (cap.type === 'prompt') {
      const rawArgs = Array.isArray(payload.arguments) ? payload.arguments : [];
      prompts.push({
        name: cap.name ?? cap.capabilityKey,
        description: cap.description ?? '',
        arguments: rawArgs
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
          .map((a) => ({
            name: String(a.name ?? ''),
            description: String(a.description ?? ''),
            required: a.required === true,
          })),
      });
    } else if (cap.type === 'resource') {
      const uri =
        typeof payload.uri === 'string'
          ? payload.uri
          : typeof payload.uriTemplate === 'string'
            ? payload.uriTemplate
            : cap.capabilityKey;
      resources.push({
        uri,
        name: cap.name ?? uri,
        mimeType: typeof payload.mimeType === 'string' ? payload.mimeType : '',
        description: cap.description ?? '',
        isTemplate: typeof payload.uriTemplate === 'string' && !payload.uri,
      });
    }
  }

  return {
    id: row.id,
    name: row.name,
    transport,
    enabled: row.enabled,
    status,
    summary,
    command,
    args,
    env,
    url,
    headers,
    secretKeys,
    errorMessage: runtime?.error ?? undefined,
    discoveredAt: runtime?.discoveredAt ?? null,
    lastSyncedLabel:
      status === 'connecting' ? '正在握手…' : formatRelativeTime(runtime?.discoveredAt),
    tools,
    prompts,
    resources,
    raw: row,
  };
}

export function buildMcpConfigJson(
  server: ServerView,
  options?: { maskSecrets?: boolean },
): string {
  const mask = options?.maskSecrets === true;
  const mapRecord = (rec: Record<string, string>) => {
    if (!mask) return rec;
    const masked: Record<string, string> = {};
    for (const key of Object.keys(rec)) {
      masked[key] = '••••••';
    }
    return masked;
  };

  const entry =
    server.transport === 'stdio'
      ? {
          command: server.command,
          args: server.args,
          ...(Object.keys(server.env).length > 0 ? { env: mapRecord(server.env) } : {}),
        }
      : {
          type: 'streamable-http',
          url: server.url,
          ...(Object.keys(server.headers).length > 0 ? { headers: mapRecord(server.headers) } : {}),
        };
  return JSON.stringify({ mcpServers: { [server.name]: entry } }, null, 2);
}

export function buildGatewayEndpointUrl(port: number, groupName?: string | null): string {
  if (groupName && groupName.trim().length > 0) {
    return `http://localhost:${port}/mcp/${encodeURIComponent(groupName.trim())}`;
  }
  return `http://localhost:${port}/mcp`;
}

export function buildGatewayClientConfigJson(options: {
  port: number;
  groupName?: string | null;
  authEnabled: boolean;
  authToken: string;
}): string {
  const trimmedGroup = options.groupName?.trim() ?? '';
  const serverKey = trimmedGroup ? `mcpdock-${trimmedGroup}` : 'mcpdock';
  const entry: Record<string, unknown> = {
    type: 'streamable-http',
    url: buildGatewayEndpointUrl(options.port, trimmedGroup || null),
  };
  if (options.authEnabled && options.authToken.trim()) {
    entry.headers = { Authorization: `Bearer ${options.authToken.trim()}` };
  }
  return JSON.stringify({ mcpServers: { [serverKey]: entry } }, null, 2);
}

export function formatShortcut(macCombo: string): string {
  const isMac = platform() === 'macos';
  if (isMac) return macCombo;
  return macCombo
    .replace(/⌘/g, 'Ctrl+')
    .replace(/⇧/g, 'Shift+')
    .replace(/⌥/g, 'Alt+')
    .replace(/⏎/g, 'Enter');
}

export function generateSecureToken(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const len = 32;
  const bytes = new Uint8Array(len);
  const cryptoObj = (
    globalThis as unknown as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }
  ).crypto;
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < len; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = 'mcp_';
  for (let i = 0; i < len; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export interface KeyValueRow {
  id: number;
  key: string;
  value: string;
}

export function parseKeyValueText(raw: string): Record<string, string> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{')) {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSON 必须是键值对象（例如 {"KEY": "VALUE"}）');
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const key = k.trim();
      if (key && v !== undefined && v !== null) {
        out[key] = String(v);
      }
    }
    return out;
  }

  const out: Record<string, string> = {};
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    const colonIdx = line.indexOf(':');
    const sepIdx =
      eqIdx > 0 && (colonIdx < 0 || eqIdx < colonIdx) ? eqIdx : colonIdx > 0 ? colonIdx : -1;
    if (sepIdx <= 0) continue;
    const key = line
      .slice(0, sepIdx)
      .replace(/^export\s+/, '')
      .trim();
    let val = line.slice(sepIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

export function inferTransportAndName(rawEndpoint: string): {
  transport: TransportType | null;
  suggestedName: string;
} {
  const trimmed = rawEndpoint.trim();
  if (!trimmed) return { transport: null, suggestedName: '' };

  if (/^https?:\/\//i.test(trimmed)) {
    let suggestedName = '';
    try {
      const normalized = trimmed.replace(/^https?:\/\//i, '');
      const hostPart = normalized.split('/')[0]?.split(':')[0] ?? '';
      const segments = hostPart.split('.').filter(Boolean);
      const meaningful =
        segments.length >= 2 &&
        (segments[0] === 'mcp' || segments[0] === 'api' || segments[0] === 'www')
          ? segments[1]
          : (segments[0] ?? '');
      suggestedName = meaningful.toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    } catch {
      suggestedName = '';
    }
    return { transport: 'streamable_http', suggestedName };
  }

  const { command, args } = splitCommandLine(trimmed);
  if (!command) return { transport: null, suggestedName: '' };

  const candidates = args.filter((arg) => !arg.startsWith('-'));
  const target = candidates[0] ?? command;
  const withoutScope = target.includes('/') ? (target.split('/').pop() ?? target) : target;
  const cleaned = withoutScope
    .replace(/@[\d.a-z-]+$/i, '')
    .replace(/\.(js|ts|mjs|cjs|py|sh|exe)$/i, '')
    .replace(/^mcp-server-/, '')
    .replace(/^server-/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();

  return {
    transport: 'stdio',
    suggestedName: cleaned || command.split('/').pop() || '',
  };
}

/**
 * 将命令行字符串按引号与空白拆分为 [command, ...args]
 */
export function splitCommandLine(raw: string): { command: string; args: string[] } {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (const ch of raw.trim()) {
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);

  const [command = '', ...args] = tokens;
  return { command, args };
}

/**
 * 将 [command, ...args] 无损格式化为命令行字符串，保留包含空白或引号的参数
 */
export function formatCommandLine(command: string, args: string[]): string {
  const quoteToken = (token: string): string => {
    if (!token) return '""';
    if (!/[\s"'\\]/.test(token)) return token;
    return `"${token.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  };
  return [command, ...args]
    .filter((t) => t.length > 0)
    .map(quoteToken)
    .join(' ');
}

/**
 * 将服务列表按列表面板的视觉展示顺序排列，确保方向键导航与列表顺序完全一致
 */
export function orderServersForDisplay(list: ServerView[], filter: string): ServerView[] {
  if (filter !== 'all') return list;
  const errored = list.filter((s) => s.status === 'error');
  const active = list.filter((s) => s.status === 'running' || s.status === 'connecting');
  const disabled = list.filter((s) => s.status === 'disabled' || s.status === 'stopped');
  return [...errored, ...active, ...disabled];
}
