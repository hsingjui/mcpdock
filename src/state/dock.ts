import {
  type AppSettings,
  type CallToolResult,
  type GatewayStatus,
  type ImportResult,
  type McpCapability,
  McpDock,
  type McpGroup,
  type McpGroupInput,
  type McpServerInput,
  type McpServerRow,
  type McpServerRuntime,
  type RuntimeSnapshot,
} from 'core';
import { unlink, writeFile } from 'fs/promises';
import { batch, computed, setColorScheme, signal } from 'nsh';
import { homedir, platform } from 'os';

import { parseMcpImportJson } from './importParser';
import { buildServerView, DEFAULT_SETTINGS, formatError, type ServerView } from './types';

export interface McpJsonImportSummary {
  servers: {
    imported: string[];
    skipped: string[];
    failed: Array<{ name: string; error: string }>;
  };
  groups: {
    imported: string[];
    skipped: string[];
    failed: Array<{ name: string; error: string }>;
  };
}

let sharedDock: McpDock | null = null;
let sharedShuttingDown = false;

function getOrCreateDock(): McpDock {
  if (!sharedDock) {
    sharedDock = new McpDock();
  }
  return sharedDock;
}

function applyThemePreference(theme: string) {
  if (theme === 'light' || theme === 'dark' || theme === 'system') {
    setColorScheme(theme);
  } else {
    setColorScheme('system');
  }
}

export function resolveHomePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('~')) return trimmed;
  try {
    const home = homedir();
    if (trimmed === '~') return home;
    if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
      return `${home}${trimmed.slice(1)}`;
    }
  } catch {
    // homedir unavailable without capability; fall through
  }
  return trimmed;
}

export function defaultBackupExportPath(): string {
  const sep = platform() === 'windows' ? '\\' : '/';
  try {
    const home = homedir();
    return `${home}${sep}Downloads${sep}mcpdock-backup.json`;
  } catch {
    return platform() === 'windows' ? 'C:\\mcpdock-backup.json' : '/tmp/mcpdock-backup.json';
  }
}

export function createDockStore() {
  const servers = signal<McpServerRow[]>([]);
  const runtimes = signal<Record<number, McpServerRuntime>>({});
  const capabilities = signal<Record<number, McpCapability[]>>({});
  const groups = signal<McpGroup[]>([]);
  const settings = signal<AppSettings>(DEFAULT_SETTINGS);
  const gateway = signal<GatewayStatus>({
    running: false,
    port: null,
    error: null,
  });

  const initialized = signal(false);
  const initError = signal<string | null>(null);
  const syncError = signal<string | null>(null);
  const busyServerIds = signal<Record<number, boolean>>({});
  const clockTick = signal(0);
  let clockTimer: ReturnType<typeof setInterval> | null = setInterval(() => {
    clockTick.update((n) => n + 1);
  }, 30_000);

  const setServerBusy = (id: number, busy: boolean) => {
    busyServerIds.update((prev) => {
      if (busy) return { ...prev, [id]: true };
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const isServerBusy = (id: number): boolean => Boolean(busyServerIds()[id]);

  let dock: McpDock | null = null;
  let loopToken = 0;
  const knownCapRevisions = new Map<number, number>();
  const deletedServerIds = new Set<number>();

  const serverViews = computed<ServerView[]>(() => {
    clockTick();
    const rtMap = runtimes();
    const capMap = capabilities();
    return servers().map((row) => buildServerView(row, rtMap[row.id], capMap[row.id] ?? []));
  });

  const groupCapabilityMap = computed<Record<number, McpCapability[]>>(() => capabilities());

  const applyCapabilitiesList = (allCaps: McpCapability[]) => {
    const grouped: Record<number, McpCapability[]> = {};
    for (const item of allCaps) {
      if (deletedServerIds.has(item.serverId)) continue;
      if (!grouped[item.serverId]) grouped[item.serverId] = [];
      grouped[item.serverId].push(item);
    }
    capabilities.set(grouped);
  };

  const fetchServerCapabilities = async (serverId: number) => {
    if (!dock || deletedServerIds.has(serverId)) return;
    try {
      const list = await dock.listCapabilities(serverId);
      if (deletedServerIds.has(serverId)) return;
      capabilities.update((prev) => ({ ...prev, [serverId]: list }));
    } catch {
      // Capability refresh is non-fatal
    }
  };

  const applySnapshot = (snapshot: RuntimeSnapshot, fetchChangedCaps: boolean) => {
    const nextRuntimes: Record<number, McpServerRuntime> = {};
    const changedIds: number[] = [];

    for (const rt of snapshot.servers) {
      if (deletedServerIds.has(rt.serverId)) continue;
      nextRuntimes[rt.serverId] = rt;
      const prevRev = knownCapRevisions.get(rt.serverId);
      const changed =
        prevRev === undefined ? rt.capabilityRevision > 0 : rt.capabilityRevision !== prevRev;
      if (fetchChangedCaps && changed) {
        changedIds.push(rt.serverId);
      }
      knownCapRevisions.set(rt.serverId, rt.capabilityRevision);
    }

    batch(() => {
      gateway.set(snapshot.gateway);
      runtimes.set(nextRuntimes);
    });

    for (const id of changedIds) {
      void fetchServerCapabilities(id);
    }
  };

  const startRuntimeLoop = (initialRevision: number) => {
    if (!dock) return;
    const currentDock = dock;
    const myToken = ++loopToken;
    syncError.set(null);

    void (async () => {
      let revision = initialRevision;
      while (myToken === loopToken && !sharedShuttingDown) {
        try {
          const next = await currentDock.waitForRuntime(revision);
          if (myToken !== loopToken || sharedShuttingDown) break;
          revision = next.revision;
          applySnapshot(next, true);
          if (syncError() !== null) syncError.set(null);
        } catch (err) {
          if (myToken !== loopToken || sharedShuttingDown) break;
          syncError.set(`运行状态同步中断：${formatError(err)}`);
          break;
        }
      }
    })();
  };

  const loadAllData = async () => {
    if (!dock) return;
    const [serverList, groupList, currentSettings, allCaps] = await Promise.all([
      dock.listServers(),
      dock.listGroups(),
      dock.settings(),
      dock.listCapabilities(null),
    ]);
    const snap = dock.runtimeSnapshot();

    batch(() => {
      servers.set(serverList);
      groups.set(groupList);
      settings.set(currentSettings);
      applyCapabilitiesList(allCaps);
      applySnapshot(snap, false);
    });

    applyThemePreference(currentSettings.theme);
    return snap.revision;
  };

  const init = async () => {
    initError.set(null);
    try {
      dock = getOrCreateDock();
      const revision = await loadAllData();
      initialized.set(true);
      if (revision !== undefined) {
        startRuntimeLoop(revision);
      }
    } catch (err) {
      initError.set(formatError(err));
      initialized.set(true);
    }
  };

  const resyncRuntime = async () => {
    if (!dock) {
      await init();
      return;
    }
    try {
      const revision = await loadAllData();
      syncError.set(null);
      if (revision !== undefined) {
        startRuntimeLoop(revision);
      }
    } catch (err) {
      syncError.set(`重新同步失败：${formatError(err)}`);
    }
  };

  const stopSyncLoop = () => {
    loopToken++;
    if (clockTimer) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
  };

  const shutdown = async () => {
    sharedShuttingDown = true;
    loopToken++;
    if (sharedDock) {
      try {
        await sharedDock.shutdown();
      } catch {
        // ignore shutdown errors during exit
      }
    }
  };

  const requireDock = (): McpDock => {
    if (!dock) {
      throw new Error(initError() ?? 'MCPDock 后端尚未初始化');
    }
    return dock;
  };

  // ── MCP 服务操作 ──

  const createServer = async (input: McpServerInput): Promise<McpServerRow> => {
    const d = requireDock();
    const row = await d.createServer(input);
    deletedServerIds.delete(row.id);
    knownCapRevisions.set(row.id, 0);
    batch(() => {
      servers.update((list) => [...list, row]);
      if (row.enabled) {
        runtimes.update((prev) => ({
          ...prev,
          [row.id]: {
            serverId: row.id,
            connected: false,
            connecting: true,
            capabilityRevision: 0,
          },
        }));
      }
    });
    if (row.enabled) {
      // 后台连接，避免表单保存被长时间阻塞
      void d.connectServer(row.id).catch(() => {});
    }
    return row;
  };

  const updateServer = async (id: number, input: McpServerInput): Promise<McpServerRow> => {
    const d = requireDock();
    const prevName = servers().find((item) => item.id === id)?.name;
    const row = await d.updateServer(id, input);
    servers.update((list) => list.map((item) => (item.id === id ? row : item)));
    if (prevName !== undefined && prevName !== row.name) {
      const updatedGroups = await d.listGroups().catch(() => null);
      if (updatedGroups) groups.set(updatedGroups);
    }
    return row;
  };

  const setServerEnabled = async (id: number, enabled: boolean): Promise<McpServerRow> => {
    const d = requireDock();
    if (isServerBusy(id)) {
      const existing = servers().find((s) => s.id === id);
      if (existing) return existing;
    }
    setServerBusy(id, true);
    // 立即反馈：启用即进入连接中，停用即清掉错误与连接中状态
    batch(() => {
      servers.update((list) => list.map((item) => (item.id === id ? { ...item, enabled } : item)));
      runtimes.update((prev) => {
        const current = prev[id];
        return {
          ...prev,
          [id]: {
            serverId: id,
            connected: enabled ? Boolean(current?.connected) : false,
            connecting: enabled ? !current?.connected : false,
            error: null,
            discoveredAt: enabled ? (current?.discoveredAt ?? null) : null,
            capabilityRevision: current?.capabilityRevision ?? 0,
          },
        };
      });
    });
    try {
      const row = await d.setServerEnabled(id, enabled);
      servers.update((list) => list.map((item) => (item.id === id ? row : item)));
      return row;
    } catch (err) {
      // 失败回滚快照
      const snap = d.runtimeSnapshot();
      applySnapshot(snap, false);
      const fresh = await d.listServers().catch(() => null);
      if (fresh) servers.set(fresh);
      throw err;
    } finally {
      setServerBusy(id, false);
    }
  };

  const deleteServer = async (id: number): Promise<void> => {
    const d = requireDock();
    deletedServerIds.add(id);
    await d.deleteServer(id);
    knownCapRevisions.delete(id);
    batch(() => {
      servers.update((list) => list.filter((item) => item.id !== id));
      runtimes.update((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      capabilities.update((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    });
    // 后端删除服务后会同步清理各分组中的引用
    const updatedGroups = await d.listGroups();
    groups.set(updatedGroups);
  };

  const refreshServer = async (id: number): Promise<McpServerRuntime> => {
    const d = requireDock();
    const target = servers().find((s) => s.id === id);
    if (!target) throw new Error('服务不存在');
    if (isServerBusy(id)) {
      return (
        runtimes()[id] ?? {
          serverId: id,
          connected: false,
          connecting: true,
          capabilityRevision: 0,
        }
      );
    }
    if (!target.enabled) {
      await setServerEnabled(id, true);
      const rt = runtimes()[id];
      return (
        rt ?? {
          serverId: id,
          connected: false,
          connecting: true,
          capabilityRevision: 0,
        }
      );
    }
    setServerBusy(id, true);
    try {
      const currentRt = runtimes()[id];
      const nextRt =
        currentRt?.connected && !currentRt.error
          ? await d.discoverCapabilities(id)
          : await d.connectServer(id);
      runtimes.update((prev) => ({ ...prev, [id]: nextRt }));
      await fetchServerCapabilities(id);
      return nextRt;
    } finally {
      setServerBusy(id, false);
    }
  };

  const refreshAllServers = async (): Promise<{ ok: number; failed: number }> => {
    const enabledList = servers().filter((s) => s.enabled);
    if (enabledList.length === 0) return { ok: 0, failed: 0 };
    const results = await Promise.allSettled(enabledList.map((srv) => refreshServer(srv.id)));
    let ok = 0;
    let failed = 0;
    for (const r of results) {
      if (r.status === 'fulfilled') ok++;
      else failed++;
    }
    return { ok, failed };
  };

  const callTool = async (
    serverId: number,
    toolName: string,
    args?: Record<string, unknown> | null,
  ): Promise<CallToolResult> => {
    const d = requireDock();
    const payload = args && Object.keys(args).length > 0 ? args : null;
    return d.callTool(serverId, toolName, payload);
  };

  const importMcpJson = async (jsonText: string): Promise<McpJsonImportSummary> => {
    const d = requireDock();
    const bundle = parseMcpImportJson(jsonText);

    const summary: McpJsonImportSummary = {
      servers: { imported: [], skipped: [], failed: [] },
      groups: { imported: [], skipped: [], failed: [] },
    };

    const existingServerNames = new Set(servers().map((s) => s.name));
    const nameToId = new Map<string, number>();
    for (const s of servers()) {
      nameToId.set(s.name, s.id);
    }

    const createdIds: number[] = [];

    for (const item of bundle.servers) {
      if (item.error || !item.input) {
        summary.servers.failed.push({
          name: item.name,
          error: item.error ?? '配置无效',
        });
        continue;
      }
      if (existingServerNames.has(item.name)) {
        summary.servers.skipped.push(item.name);
        continue;
      }
      try {
        const created = await d.createServer(item.input);
        deletedServerIds.delete(created.id);
        existingServerNames.add(created.name);
        nameToId.set(created.name, created.id);
        summary.servers.imported.push(created.name);
        if (created.enabled) createdIds.push(created.id);
      } catch (err) {
        summary.servers.failed.push({ name: item.name, error: formatError(err) });
      }
    }

    if (bundle.groups.length > 0) {
      const existingGroupNames = new Set(groups().map((g) => g.name));
      for (const g of bundle.groups) {
        if (existingGroupNames.has(g.name)) {
          summary.groups.skipped.push(g.name);
          continue;
        }
        try {
          const selections = g.servers
            .map((sel) => {
              const serverId = nameToId.get(sel.name);
              if (serverId === undefined) return null;
              return {
                serverId,
                name: sel.name,
                tools: sel.tools,
                prompts: sel.prompts,
                resources: sel.resources,
              };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null);
          await d.createGroup({ name: g.name, config: { servers: selections } });
          existingGroupNames.add(g.name);
          summary.groups.imported.push(g.name);
        } catch (err) {
          summary.groups.failed.push({ name: g.name, error: formatError(err) });
        }
      }
    }

    const [freshServers, freshGroups] = await Promise.all([d.listServers(), d.listGroups()]);
    batch(() => {
      servers.set(freshServers);
      groups.set(freshGroups);
    });

    // 后台并发连接刚导入且启用的服务
    for (const id of createdIds) {
      void d.connectServer(id).catch(() => {});
    }

    return summary;
  };

  // ── 分组管理 ──

  const createGroup = async (input: McpGroupInput): Promise<McpGroup> => {
    const d = requireDock();
    const created = await d.createGroup(input);
    const list = await d.listGroups();
    groups.set(list);
    return created;
  };

  const updateGroup = async (id: string, input: McpGroupInput): Promise<McpGroup> => {
    const d = requireDock();
    const updated = await d.updateGroup(id, input);
    const list = await d.listGroups();
    groups.set(list);
    return updated;
  };

  const deleteGroup = async (id: string): Promise<void> => {
    const d = requireDock();
    await d.deleteGroup(id);
    groups.update((list) => list.filter((g) => g.id !== id));
  };

  const groupsContainingServer = (serverId: number): McpGroup[] =>
    groups().filter((g) => g.config.servers.some((s) => s.serverId === serverId));

  const toggleServerInGroup = async (
    server: ServerView,
    groupId: string,
    included: boolean,
  ): Promise<McpGroup> => {
    const target = groups().find((g) => g.id === groupId);
    if (!target) throw new Error('分组不存在');
    const exists = target.config.servers.some((s) => s.serverId === server.id);
    const nextServers = included
      ? exists
        ? target.config.servers
        : [
            ...target.config.servers,
            {
              serverId: server.id,
              name: server.name,
              tools: null,
              prompts: null,
              resources: null,
            },
          ]
      : target.config.servers.filter((s) => s.serverId !== server.id);
    return updateGroup(groupId, {
      name: target.name,
      config: { servers: nextServers },
    });
  };

  // ── 设置、网关与备份 ──

  const findAvailablePort = async (preferred: number): Promise<number> => {
    const d = requireDock();
    return d.findAvailablePort(preferred);
  };

  const reconnectEnabledServers = async (): Promise<void> => {
    const d = requireDock();
    await d.reconnectEnabledServers();
  };

  const updateSettings = async (next: AppSettings): Promise<AppSettings> => {
    const d = requireDock();
    const updated = await d.updateSettings(next);
    settings.set(updated);
    applyThemePreference(updated.theme);
    // 立即同步最新网关状态（例如新端口绑定成功或端口占用）
    const snap = d.runtimeSnapshot();
    gateway.set(snap.gateway);
    return updated;
  };

  const restartGateway = async (): Promise<GatewayStatus> => {
    const d = requireDock();
    const status = await d.restartGateway();
    gateway.set(status);
    return status;
  };

  const exportBackup = async (rawPath: string): Promise<string> => {
    const d = requireDock();
    const resolved = resolveHomePath(rawPath);
    if (!resolved) throw new Error('请填写有效的导出路径');
    await d.exportBackup(resolved);
    return resolved;
  };

  const importBackupPath = async (rawPath: string): Promise<ImportResult> => {
    const d = requireDock();
    const resolved = resolveHomePath(rawPath);
    if (!resolved) throw new Error('请填写有效的备份文件路径');
    const result = await d.importBackup(resolved);
    await loadAllData();
    return result;
  };

  const importBackupContent = async (jsonContent: string): Promise<ImportResult> => {
    const d = requireDock();
    const sep = platform() === 'windows' ? '\\' : '/';
    let dir = platform() === 'windows' ? 'C:\\Windows\\Temp' : '/tmp';
    try {
      const home = homedir();
      if (platform() === 'macos') {
        dir = `${home}/Library/Caches`;
      } else if (platform() === 'windows') {
        dir = `${home}\\AppData\\Local\\Temp`;
      }
    } catch {
      // use fallback temp dir
    }
    const tempPath = `${dir}${sep}mcpdock-import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`;
    await writeFile(tempPath, jsonContent);
    try {
      const result = await d.importBackup(tempPath);
      await loadAllData();
      return result;
    } finally {
      await unlink(tempPath).catch(() => {});
    }
  };

  return {
    servers,
    serverViews,
    runtimes,
    capabilities: groupCapabilityMap,
    groups,
    settings,
    gateway,
    initialized,
    initError,
    syncError,
    busyServerIds,
    isServerBusy,
    init,
    resyncRuntime,
    stopSyncLoop,
    shutdown,
    createServer,
    updateServer,
    setServerEnabled,
    deleteServer,
    refreshServer,
    refreshAllServers,
    callTool,
    importMcpJson,
    createGroup,
    updateGroup,
    deleteGroup,
    groupsContainingServer,
    toggleServerInGroup,
    updateSettings,
    findAvailablePort,
    reconnectEnabledServers,
    restartGateway,
    exportBackup,
    importBackupPath,
    importBackupContent,
  };
}

export type DockStore = ReturnType<typeof createDockStore>;
