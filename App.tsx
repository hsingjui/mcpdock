import type { AppSettings, McpGroupInput, McpServerInput } from 'core';
import { Clipboard, cleanup, colorScheme, computed, effect, mount, signal, Text, View } from 'nsh';
import { AlertDialog, Button, ResizablePanel, ResizablePanelGroup } from 'nsh/base';
import { Application, currentWindow, isAvailable as isDesktop, Menu, Tray } from 'nsh/desktop';

import trayIconSvg from './src/assets/icons/server.svg';
import { pressActiveStyle, pressTransitionStyle } from './src/motion';
import { createDockStore } from './src/state/dock';
import {
  buildGatewayClientConfigJson,
  buildGatewayEndpointUrl,
  buildMcpConfigJson,
  formatError,
  orderServersForDisplay,
  type ServerView,
} from './src/state/types';
import { pureGlassStyle, semanticPalette } from './src/theme';
import { Icon } from './src/ui/Icon';
import { StageReveal } from './src/ui/StageReveal';
import { ToastBanner, type ToastItem } from './src/ui/ToastBanner';
import { GroupInspector } from './src/views/group/GroupInspector';
import { GroupListPane } from './src/views/group/GroupListPane';
import { AddServerSheet } from './src/views/home/AddServerSheet';
import { ServerInspector } from './src/views/home/ServerInspector';
import { ServerListPane } from './src/views/home/ServerListPane';
import {
  type NavSection,
  Sidebar,
  type SidebarCounts,
  type SmartFilter,
} from './src/views/home/Sidebar';
import { SettingsView } from './src/views/settings/SettingsView';

function App() {
  const dock = createDockStore();

  const activeSection = signal<NavSection>('mcp');
  const activeFilter = signal<SmartFilter>('all');
  const selectedServerId = signal<number | null>(null);
  const selectedGroupId = signal<string | null>(null);
  const creatingGroup = signal(false);

  const serverSearchOpen = signal(false);
  const serverSearchQuery = signal('');
  const groupSearchOpen = signal(false);
  const groupSearchQuery = signal('');
  const sidebarVisible = signal(true);

  const groupDirty = signal(false);
  const settingsDirty = signal(false);

  const serverSheetOpen = signal(false);
  const serverSheetMode = signal<'manual' | 'import'>('manual');
  const editingServer = signal<ServerView | null>(null);

  const toast = signal<ToastItem | null>(null);
  let toastSeq = 0;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  const notify = (
    message: string,
    options?: boolean | { isError?: boolean; actionLabel?: string; onAction?: () => void },
  ) => {
    const opts = typeof options === 'boolean' ? { isError: options } : (options ?? {});
    toastSeq += 1;
    toast.set({
      id: toastSeq,
      message,
      isError: opts.isError,
      actionLabel: opts.actionLabel,
      onAction: opts.onAction,
    });
    if (toastTimer) clearTimeout(toastTimer);
    const duration = opts.actionLabel ? 6500 : opts.isError ? 5000 : 2600;
    toastTimer = setTimeout(() => toast.set(null), duration);
  };

  // 启动后端并注册桌面生命周期与托盘常驻
  void dock.init();
  cleanup(() => {
    if (toastTimer) clearTimeout(toastTimer);
    dock.stopSyncLoop();
  });

  const activeGatewayPort = computed(() => dock.gateway().port ?? dock.settings().port);

  const sidebarCounts = computed<SidebarCounts>(() => {
    const all = dock.serverViews();
    return {
      all: all.length,
      running: all.filter((s) => s.status === 'running').length,
      error: all.filter((s) => s.status === 'error').length,
      disabled: all.filter((s) => !s.enabled || s.status === 'disabled').length,
      stdio: all.filter((s) => s.transport === 'stdio').length,
      http: all.filter((s) => s.transport === 'streamable_http').length,
      groups: dock.groups().length,
    };
  });

  const handleRestartGateway = async () => {
    try {
      const status = await dock.restartGateway();
      if (status.error) {
        notify(`网关启动失败：${status.error}`, true);
      } else {
        notify(`本地网关已在 :${status.port ?? dock.settings().port} 重启`);
      }
    } catch (err) {
      notify(`重启网关失败：${formatError(err)}`, true);
    }
  };

  const handleAutoFixGatewayPort = async () => {
    try {
      const current = dock.settings();
      const suggested = await dock.findAvailablePort(current.port);
      const saved = await dock.updateSettings({ ...current, port: suggested });
      const gw = dock.gateway();
      if (gw.error) {
        notify(`切换到端口 ${saved.port} 仍失败：${gw.error}`, true);
      } else {
        notify(`已自动切换至空闲端口 :${saved.port} 并启动网关`);
      }
    } catch (err) {
      notify(`探测空闲端口失败：${formatError(err)}`, true);
    }
  };

  const handleCopyGlobalClientJson = () => {
    const s = dock.settings();
    const json = buildGatewayClientConfigJson({
      port: activeGatewayPort(),
      authEnabled: s.authEnabled,
      authToken: s.authToken,
    });
    void Clipboard.writeText(json);
    notify(
      s.authEnabled ? '已复制全局接入 JSON（已含 Bearer 鉴权头）' : '已复制全局客户端接入 JSON',
    );
  };

  const handleCopyGlobalEndpoint = () => {
    const url = buildGatewayEndpointUrl(activeGatewayPort());
    void Clipboard.writeText(url);
    notify(`已复制网关端点 ${url}`);
  };

  if (isDesktop) {
    const win = currentWindow();
    Application.setQuitMode('explicit');
    win.set({
      title: 'MCPDock',
      titleBar: { style: 'hidden', height: 56, controlsOffset: { x: 18, y: 20 } },
      backdrop: 'sidebar',
      minSize: { width: 860, height: 580 },
      closeOnPress: false,
    });
    win.setBounds({ size: { width: 1000, height: 650 } });

    const showMainWindow = () => {
      win.restore();
      win.show();
      win.focus();
    };

    // 关闭主窗口时隐藏到系统托盘，保持本地网关与 MCP 上游持续服务，不打断客户端
    const stopCloseListener = win.on('closePress', () => {
      win.hide();
    });
    const stopReopenListener = Application.on('reopen', () => {
      showMainWindow();
    });

    let quitting = false;
    const performGracefulQuit = () => {
      if (quitting) return;
      quitting = true;
      Tray.set(null);
      void Promise.race([
        dock.shutdown(),
        new Promise<void>((resolve) => setTimeout(resolve, 4000)),
      ]).finally(() => {
        Application.quit();
      });
    };

    const stopQuitListener = Application.on('quitRequest', performGracefulQuit);

    // 系统托盘常驻菜单：随时查看网关状态、一键复制接入配置或唤回窗口
    effect(() => {
      const gw = dock.gateway();
      const port = activeGatewayPort();
      const runningCount = sidebarCounts().running;
      const statusText = gw.error
        ? `网关异常（端口 ${port}）`
        : gw.running
          ? `本地网关 :${port} · ${runningCount} 服务运行中`
          : '本地网关启动中…';

      Tray.set({
        icon: trayIconSvg,
        tooltip: `MCPDock — ${statusText}`,
        onClick: showMainWindow,
        menu: [
          { label: statusText, disabled: true },
          { type: 'separator' },
          { label: '打开 MCPDock 主窗口', onSelect: showMainWindow },
          { label: '复制客户端接入 JSON', onSelect: handleCopyGlobalClientJson },
          { label: '复制网关端点 URL', onSelect: handleCopyGlobalEndpoint },
          { type: 'separator' },
          { label: '重启本地网关', onSelect: () => void handleRestartGateway() },
          { type: 'separator' },
          { label: '退出 MCPDock', onSelect: performGracefulQuit },
        ],
      });
    });

    cleanup(() => {
      stopCloseListener();
      stopReopenListener();
      stopQuitListener();
      Tray.set(null);
    });
  }

  // 当当前选中的服务或分组已不存在时自动收起详情回到两栏（默认不自动选中首项）
  effect(() => {
    const list = dock.serverViews();
    const current = selectedServerId();
    if (current !== null && !list.some((s) => s.id === current)) {
      selectedServerId.set(null);
    }
  });

  effect(() => {
    const list = dock.groups();
    const current = selectedGroupId();
    if (creatingGroup()) return;
    if (current !== null && !list.some((g) => g.id === current)) {
      selectedGroupId.set(null);
    }
  });

  const filteredServers = computed(() => {
    const q = serverSearchQuery().trim().toLowerCase();
    const f = activeFilter();
    return dock.serverViews().filter((s) => {
      if (f === 'running' && s.status !== 'running') return false;
      if (f === 'error' && s.status !== 'error') return false;
      if (f === 'disabled' && s.enabled && s.status !== 'disabled') return false;
      if (f === 'stdio' && s.transport !== 'stdio') return false;
      if (f === 'http' && s.transport !== 'streamable_http') return false;
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || s.summary.toLowerCase().includes(q);
    });
  });

  const displayedServers = computed(() =>
    orderServersForDisplay(filteredServers(), activeFilter()),
  );

  // 当筛选或搜索结果变化且当前选中项不在结果中时，自动收起详情回到两栏
  effect(() => {
    const visible = displayedServers();
    const current = selectedServerId();
    if (current !== null && !visible.some((s) => s.id === current)) {
      selectedServerId.set(null);
    }
  });

  const detailVisible = computed(() => {
    if (dock.initError()) return true;
    if (activeSection() === 'settings') return true;
    if (activeSection() === 'mcp') return selectedServerId() !== null;
    if (activeSection() === 'group') return creatingGroup() || selectedGroupId() !== null;
    return false;
  });

  const filteredGroups = computed(() => {
    const q = groupSearchQuery().trim().toLowerCase();
    if (!q) return dock.groups();
    return dock.groups().filter((g) => g.name.toLowerCase().includes(q));
  });

  const selectedServer = computed(() => {
    const id = selectedServerId();
    if (id === null) return null;
    return dock.serverViews().find((s) => s.id === id) ?? null;
  });

  const selectedGroup = computed(() => {
    const id = selectedGroupId();
    if (id === null) return null;
    return dock.groups().find((g) => g.id === id) ?? null;
  });

  // ── 未保存草稿拦截保护 ──

  const confirmLeaveIfDirty = async (targetDesc: string): Promise<boolean> => {
    const hasUnsavedGroup = activeSection() === 'group' && groupDirty();
    const hasUnsavedSettings = activeSection() === 'settings' && settingsDirty();
    if (!hasUnsavedGroup && !hasUnsavedSettings) return true;

    const res = await AlertDialog.show({
      title: '有未保存的修改',
      description: `当前${hasUnsavedGroup ? '分组' : '偏好设置'}尚有未保存更改，${targetDesc}将放弃这些修改。`,
      actions: [
        { id: 'stay', label: '留在当前页', role: 'cancel' },
        { id: 'discard', label: '放弃修改', role: 'destructive' },
      ],
    });
    if (res.action !== 'discard') return false;
    groupDirty.set(false);
    settingsDirty.set(false);
    return true;
  };

  const navigateSection = async (next: NavSection): Promise<boolean> => {
    if (next === activeSection()) return true;
    if (!(await confirmLeaveIfDirty('切换页面'))) return false;
    activeSection.set(next);
    return true;
  };

  const selectFilterSafely = async (filter: SmartFilter) => {
    if (activeSection() !== 'mcp') {
      if (!(await navigateSection('mcp'))) return;
    }
    activeFilter.set(filter);
  };

  const selectGroupSafely = async (id: string) => {
    if (!creatingGroup() && selectedGroupId() === id) {
      if (!(await confirmLeaveIfDirty('收起分组详情'))) return;
      selectedGroupId.set(null);
      return;
    }
    if (!(await confirmLeaveIfDirty('切换分组'))) return;
    creatingGroup.set(false);
    selectedGroupId.set(id);
  };

  const closeGroupDetailSafely = async () => {
    if (!creatingGroup() && selectedGroupId() === null) return;
    if (!(await confirmLeaveIfDirty('收起分组详情'))) return;
    groupDirty.set(false);
    creatingGroup.set(false);
    selectedGroupId.set(null);
  };

  const closeActiveDetailSafely = async () => {
    if (activeSection() === 'mcp') {
      selectedServerId.set(null);
    } else if (activeSection() === 'group') {
      await closeGroupDetailSafely();
    }
  };

  const startCreateGroupSafely = async () => {
    if (creatingGroup()) return;
    if (!(await confirmLeaveIfDirty('新建分组'))) return;
    creatingGroup.set(true);
  };

  const moveSelection = (delta: -1 | 1) => {
    if (activeSection() === 'mcp') {
      const list = displayedServers();
      if (list.length === 0) return;
      const idx = list.findIndex((s) => s.id === selectedServerId());
      const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
      selectedServerId.set(list[nextIdx].id);
    } else if (activeSection() === 'group') {
      const list = filteredGroups();
      if (list.length === 0) return;
      const idx = list.findIndex((g) => g.id === selectedGroupId());
      const nextIdx = idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
      void selectGroupSafely(list[nextIdx].id);
    }
  };

  // ── 服务事件处理 ──

  const openAddServer = (mode: 'manual' | 'import') => {
    editingServer.set(null);
    serverSheetMode.set(mode);
    serverSheetOpen.set(true);
  };

  const openEditServer = (server: ServerView) => {
    editingServer.set(server);
    serverSheetMode.set('manual');
    serverSheetOpen.set(true);
  };

  const handleSaveServer = async (input: McpServerInput, editingId: number | null) => {
    if (editingId === null) {
      const created = await dock.createServer(input);
      activeSection.set('mcp');
      // 仅当当前筛选会隐藏新服务时，才切回「全部服务」，不无故打断筛选上下文
      const curFilter = activeFilter();
      const matchesCurrentFilter =
        curFilter === 'all' ||
        (curFilter === 'stdio' && created.transportType === 'stdio') ||
        (curFilter === 'http' && created.transportType === 'streamable_http') ||
        (curFilter === 'disabled' && !created.enabled);
      if (!matchesCurrentFilter) {
        activeFilter.set('all');
      }
      selectedServerId.set(created.id);
      notify(`已添加服务 ${created.name}`);
    } else {
      const updated = await dock.updateServer(editingId, input);
      notify(`已保存服务 ${updated.name}`);
    }
  };

  const handleImportJson = async (jsonText: string) => {
    const summary = await dock.importMcpJson(jsonText);
    const totalImported = summary.servers.imported.length + summary.groups.imported.length;
    if (totalImported > 0) {
      activeSection.set('mcp');
      activeFilter.set('all');
      notify(
        `导入完成：新增 ${summary.servers.imported.length} 服务${summary.groups.imported.length > 0 ? `，${summary.groups.imported.length} 分组` : ''}`,
      );
    } else if (summary.servers.skipped.length > 0) {
      notify(`已跳过 ${summary.servers.skipped.length} 个同名服务`);
    }
    return summary;
  };

  const handleToggleServer = (id: number, enabled: boolean) => {
    const target = dock.serverViews().find((s) => s.id === id);
    if (target) {
      notify(enabled ? `正在连接 ${target.name}…` : `已停用 ${target.name}`);
    }
    void dock.setServerEnabled(id, enabled).catch((err) => {
      notify(`操作失败：${formatError(err)}`, true);
    });
  };

  const handleRefreshServer = (id: number) => {
    const target = dock.serverViews().find((s) => s.id === id);
    if (target) notify(`正在刷新 ${target.name}…`);
    void dock
      .refreshServer(id)
      .then(() => {
        if (target) notify(`已同步 ${target.name} 的能力列表`);
      })
      .catch((err) => notify(`刷新失败：${formatError(err)}`, true));
  };

  const handleRefreshAll = () => {
    notify('正在刷新所有已启用服务…');
    void dock
      .refreshAllServers()
      .then(({ ok, failed }) => {
        if (ok === 0 && failed === 0) {
          notify('当前没有已启用的服务');
        } else if (failed === 0) {
          notify(`已刷新全部 ${ok} 个服务`);
        } else {
          notify(`刷新完成：${ok} 成功，${failed} 失败`, true);
        }
      })
      .catch((err) => notify(`刷新失败：${formatError(err)}`, true));
  };

  const handleDeleteServer = async (id: number) => {
    const target = dock.serverViews().find((s) => s.id === id);
    if (!target) return;

    const affectedGroups = dock.groupsContainingServer(id);
    const description =
      affectedGroups.length > 0
        ? `删除后无法恢复，且该服务将从以下 ${affectedGroups.length} 个分组中一并移除：${affectedGroups.map((g) => g.name).join('、')}。`
        : '删除后该服务的配置与缓存能力将被永久移除，无法恢复。';

    const confirm = await AlertDialog.show({
      title: `确认删除服务「${target.name}」？`,
      description,
      actions: [
        { id: 'cancel', label: '取消', role: 'cancel' },
        { id: 'delete', label: '删除服务', role: 'destructive' },
      ],
    });
    if (confirm.action !== 'delete') return;

    try {
      await dock.deleteServer(id);
      notify(`已删除服务 ${target.name}`);
    } catch (err) {
      notify(`删除失败：${formatError(err)}`, true);
    }
  };

  const handleCopyConfig = (server: ServerView, maskSecrets = false) => {
    void Clipboard.writeText(buildMcpConfigJson(server, { maskSecrets }));
    notify(
      maskSecrets
        ? `已复制 ${server.name} 的脱敏 MCP JSON`
        : server.secretKeys.length > 0
          ? `已复制 ${server.name} 的 MCP JSON（包含明文密钥，请注意安全）`
          : `已复制 ${server.name} 的 MCP JSON`,
    );
  };

  const handleToggleServerInGroup = async (
    server: ServerView,
    groupId: string,
    included: boolean,
  ) => {
    try {
      const updated = await dock.toggleServerInGroup(server, groupId, included);
      notify(
        included
          ? `已将 ${server.name} 加入分组 ${updated.name}`
          : `已将 ${server.name} 移出分组 ${updated.name}`,
      );
    } catch (err) {
      notify(`更新分组失败：${formatError(err)}`, true);
    }
  };

  // ── 分组事件处理 ──

  const handleSaveGroup = async (input: McpGroupInput, editingId: string | null) => {
    if (editingId === null) {
      const created = await dock.createGroup(input);
      creatingGroup.set(false);
      selectedGroupId.set(created.id);
      notify(`已创建分组 ${created.name}（端点已即时生效）`);
    } else {
      const updated = await dock.updateGroup(editingId, input);
      notify(`已保存分组 ${updated.name}`);
    }
  };

  const handleDeleteGroup = async (id: string) => {
    const target = dock.groups().find((g) => g.id === id);
    if (!target) return;

    const confirm = await AlertDialog.show({
      title: `确认删除分组「${target.name}」？`,
      description: `删除后端点 /mcp/${encodeURIComponent(target.name)} 将立即停止访问（不会删除组内的 MCP 服务）。`,
      actions: [
        { id: 'cancel', label: '取消', role: 'cancel' },
        { id: 'delete', label: '删除分组', role: 'destructive' },
      ],
    });
    if (confirm.action !== 'delete') return;

    try {
      await dock.deleteGroup(id);
      groupDirty.set(false);
      notify(`已删除分组 ${target.name}`);
    } catch (err) {
      notify(`删除分组失败：${formatError(err)}`, true);
    }
  };

  // ── 设置事件处理 ──

  const handleSaveSettings = async (
    next: AppSettings,
    options?: { silent?: boolean; promptReconnectIfChanged?: boolean },
  ) => {
    const saved = await dock.updateSettings(next);
    if (options?.silent) return;
    const gw = dock.gateway();
    if (gw.error) {
      notify(`设置已保存，但端口 ${saved.port} 启动失败，请检查端口占用`, true);
    } else if (options?.promptReconnectIfChanged && sidebarCounts().running > 0) {
      notify('设置已保存，可重连在线服务立即应用新代理/保活', {
        actionLabel: '立即重连',
        onAction: () => {
          void dock
            .reconnectEnabledServers()
            .then(() => notify('正在重新连接已启用服务…'))
            .catch((err) => notify(`重连失败：${formatError(err)}`, true));
        },
      });
    } else {
      notify('偏好设置已保存');
    }
  };

  // ── 桌面菜单栏 ──
  if (isDesktop) {
    effect(() => {
      Menu.setApplicationMenu([
        {
          label: 'MCPDock',
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'showAll' },
            { type: 'separator' },
            { role: 'quit' },
          ],
        },
        {
          label: '服务',
          submenu: [
            {
              label: '新建服务…',
              shortcut: 'mod+n',
              onSelect: () => openAddServer('manual'),
            },
            {
              label: '导入配置 / 备份…',
              shortcut: 'mod+shift+i',
              onSelect: () => openAddServer('import'),
            },
            { type: 'separator' },
            {
              label: activeSection() === 'group' ? '搜索分组' : '搜索服务',
              shortcut: 'mod+f',
              onSelect: () => {
                if (activeSection() === 'group') {
                  groupSearchOpen.set(true);
                } else {
                  void navigateSection('mcp').then((moved) => {
                    if (moved) serverSearchOpen.set(true);
                  });
                }
              },
            },
            {
              label: '上一项',
              shortcut: 'up',
              when: 'notEditing',
              onSelect: () => moveSelection(-1),
            },
            {
              label: '下一项',
              shortcut: 'down',
              when: 'notEditing',
              onSelect: () => moveSelection(1),
            },
            { type: 'separator' },
            {
              label: '刷新全部服务',
              shortcut: 'mod+r',
              onSelect: handleRefreshAll,
            },
          ],
        },
        {
          label: '编辑',
          submenu: [
            { role: 'undo' },
            { role: 'redo' },
            { type: 'separator' },
            { role: 'cut' },
            { role: 'copy' },
            { role: 'paste' },
            { role: 'selectAll' },
          ],
        },
        {
          label: '视图',
          submenu: [
            {
              label: '全部服务',
              shortcut: 'mod+1',
              onSelect: () => {
                void selectFilterSafely('all');
              },
            },
            {
              label: '服务分组',
              shortcut: 'mod+2',
              onSelect: () => void navigateSection('group'),
            },
            {
              label: '偏好设置',
              shortcut: 'mod+3',
              onSelect: () => void navigateSection('settings'),
            },
            { type: 'separator' },
            {
              label: sidebarVisible() ? '隐藏侧边栏' : '显示侧边栏',
              shortcut: 'mod+\\',
              onSelect: () => sidebarVisible.update((v) => !v),
            },
            {
              label: '收起详情面板',
              disabled: !detailVisible() || activeSection() === 'settings',
              onSelect: () => void closeActiveDetailSafely(),
            },
            { type: 'separator' },
            { role: 'toggleFullScreen' },
          ],
        },
        {
          label: '窗口',
          submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }],
        },
      ]);
    });
  }

  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());

  return (
    /* 严格对齐 macOS 26 备忘录三栏结构：左透底源列表(236) | 中紧凑列表(304) | 右宽敞主舞台(flex-1) */
    <View class="relative flex-1 flex-row">
      <ResizablePanelGroup
        axis="horizontal"
        class="flex-1"
        handleClass="w-[1px] bg-black/[0.08] dark:bg-white/[0.09] group-hover:w-[2px] group-hover:bg-black/20 dark:group-hover:bg-white/25 group-active:w-[2px] group-active:bg-black/30 dark:group-active:bg-white/35 transition-all duration-150"
        handleThumbClass="h-7 w-[3px] rounded-full bg-black/25 dark:bg-white/35 opacity-0 group-hover:opacity-70 group-active:opacity-100 group-active:h-9 transition-all duration-150"
      >
        {/* 左栏：贴边透底毛玻璃源列表（可折叠） */}
        <ResizablePanel fixed size={226} minSize={206} maxSize={268} visible={sidebarVisible()}>
          <Sidebar
            activeSection={activeSection}
            activeFilter={activeFilter}
            counts={sidebarCounts}
            onSelectFilter={(f) => void selectFilterSafely(f)}
            onSelectSection={(section) => void navigateSection(section)}
            onOpenImport={() => openAddServer('import')}
            onToggleSidebar={() => sidebarVisible.update((v) => !v)}
            gateway={dock.gateway}
            fallbackPort={() => dock.settings().port}
            authEnabled={() => dock.settings().authEnabled}
            authToken={() => dock.settings().authToken}
            syncError={dock.syncError}
            onResyncRuntime={dock.resyncRuntime}
            onRestartGateway={handleRestartGateway}
            onAutoFixGatewayPort={handleAutoFixGatewayPort}
            onNotify={(msg) => notify(msg)}
          />
        </ResizablePanel>

        {/* 中栏：默认两栏时撑满右侧主区，点击服务/分组后收敛为列表栏展开三栏 */}
        <ResizablePanel
          fixed={detailVisible()}
          size={detailVisible() ? (sidebarVisible() ? 276 : 332) : null}
          minSize={detailVisible() ? (sidebarVisible() ? 244 : 296) : 320}
          maxSize={detailVisible() ? 380 : null}
          visible={activeSection() === 'mcp' || activeSection() === 'group'}
        >
          <StageReveal
            triggerKey={() => (activeSection() === 'group' ? 'group' : 'mcp')}
            direction={() => 'fade'}
            class="flex-1"
          >
            {activeSection() === 'mcp' ? (
              <ServerListPane
                servers={dock.serverViews}
                filteredServers={filteredServers}
                filter={activeFilter}
                selectedId={selectedServerId}
                busyServerIds={dock.busyServerIds}
                searchOpen={serverSearchOpen}
                searchQuery={serverSearchQuery}
                sidebarVisible={sidebarVisible}
                wide={() => !detailVisible()}
                onSelectServer={(id) =>
                  selectedServerId.set(selectedServerId() === id ? null : id)
                }
                onToggleSearch={() => {
                  if (serverSearchOpen()) {
                    serverSearchQuery.set('');
                    serverSearchOpen.set(false);
                  } else {
                    serverSearchOpen.set(true);
                  }
                }}
                onChangeSearch={(q) => serverSearchQuery.set(q)}
                onCloseSearch={() => {
                  serverSearchQuery.set('');
                  serverSearchOpen.set(false);
                }}
                onResetFilter={() => {
                  serverSearchQuery.set('');
                  activeFilter.set('all');
                }}
                onToggleSidebar={() => sidebarVisible.update((v) => !v)}
                onToggleServer={handleToggleServer}
                onRefreshServer={handleRefreshServer}
                onRefreshAll={handleRefreshAll}
                onEditServer={openEditServer}
                onDeleteServer={(id) => void handleDeleteServer(id)}
                onOpenAdd={openAddServer}
                onCopyConfig={(srv) => handleCopyConfig(srv, false)}
              />
            ) : (
              <GroupListPane
                groups={dock.groups}
                filteredGroups={filteredGroups}
                selectedGroupId={selectedGroupId}
                creating={creatingGroup}
                searchOpen={groupSearchOpen}
                searchQuery={groupSearchQuery}
                sidebarVisible={sidebarVisible}
                wide={() => !detailVisible()}
                gatewayPort={activeGatewayPort}
                authEnabled={() => dock.settings().authEnabled}
                authToken={() => dock.settings().authToken}
                onSelectGroup={(id) => void selectGroupSafely(id)}
                onStartCreate={() => void startCreateGroupSafely()}
                onDeleteGroup={(id) => void handleDeleteGroup(id)}
                onToggleSearch={() => {
                  if (groupSearchOpen()) {
                    groupSearchQuery.set('');
                    groupSearchOpen.set(false);
                  } else {
                    groupSearchOpen.set(true);
                  }
                }}
                onChangeSearch={(q) => groupSearchQuery.set(q)}
                onCloseSearch={() => {
                  groupSearchQuery.set('');
                  groupSearchOpen.set(false);
                }}
                onToggleSidebar={() => sidebarVisible.update((v) => !v)}
                onNotify={(msg) => notify(msg)}
              />
            )}
          </StageReveal>
        </ResizablePanel>

        {/* 右栏：选中服务/分组、新建分组或进入偏好设置时显示 */}
        <ResizablePanel minSize={420} visible={detailVisible()}>
          <StageReveal
            triggerKey={() => (dock.initError() ? 'init-error' : activeSection())}
            direction={() => 'up'}
            class="flex-1"
          >
            {dock.initError() ? (
              <View
                class="flex-1 items-center justify-center px-10"
                style={{ backgroundColor: palette().canvasBg }}
              >
                <View
                  class="max-w-[420px] flex-col items-center gap-3 rounded-[18px] p-6"
                  style={pureGlassStyle()}
                >
                  <Icon name="alert" size={24} color={palette().statusErrorDot} />
                  <Text class="text-[15px] font-semibold" style={{ color: palette().textPrimary }}>
                    后端初始化失败
                  </Text>
                  <Text
                    class="text-center text-[12.5px] leading-5"
                    style={{
                      color: palette().statusErrorText,
                      fontFamily: 'SF Mono, Menlo, monospace',
                    }}
                  >
                    {dock.initError()}
                  </Text>
                  <Button
                    onPress={() => void dock.init()}
                    class="mt-1 h-8 rounded-full px-4"
                    style={[{ backgroundColor: palette().brand }, pressTransitionStyle()]}
                    hoverStyle={{ opacity: 0.92 }}
                    activeStyle={pressActiveStyle(0.96)}
                  >
                    <Text class="text-[12.5px] font-semibold text-white">重试初始化</Text>
                  </Button>
                </View>
              </View>
            ) : activeSection() === 'mcp' ? (
              <ServerInspector
                server={selectedServer}
                hasAnyServers={() => dock.serverViews().length > 0}
                groups={dock.groups}
                busyServerIds={dock.busyServerIds}
                onOpenAdd={openAddServer}
                onEditServer={openEditServer}
                onToggle={handleToggleServer}
                onRefresh={handleRefreshServer}
                onDelete={(id) => void handleDeleteServer(id)}
                onToggleServerInGroup={handleToggleServerInGroup}
                onCopyConfig={handleCopyConfig}
                onCallTool={dock.callTool}
                onClose={() => selectedServerId.set(null)}
                onNotify={(msg) => notify(msg)}
              />
            ) : activeSection() === 'group' ? (
              <GroupInspector
                group={selectedGroup}
                creating={creatingGroup}
                servers={dock.serverViews}
                capabilities={dock.capabilities}
                gatewayPort={activeGatewayPort}
                authEnabled={() => dock.settings().authEnabled}
                authToken={() => dock.settings().authToken}
                onDirtyChange={(d) => groupDirty.set(d)}
                onStartCreate={() => void startCreateGroupSafely()}
                onCancelCreate={() => {
                  groupDirty.set(false);
                  creatingGroup.set(false);
                }}
                onClose={() => void closeGroupDetailSafely()}
                onSaveGroup={handleSaveGroup}
                onDeleteGroup={handleDeleteGroup}
                onNotify={(msg) => notify(msg)}
              />
            ) : (
              <SettingsView
                settings={dock.settings}
                gateway={dock.gateway}
                sidebarVisible={sidebarVisible}
                onDirtyChange={(d) => settingsDirty.set(d)}
                onToggleSidebar={() => sidebarVisible.update((v) => !v)}
                onSaveSettings={handleSaveSettings}
                onRestartGateway={handleRestartGateway}
                onAutoFixGatewayPort={handleAutoFixGatewayPort}
                onExportBackup={dock.exportBackup}
                onImportBackupContent={dock.importBackupContent}
                onNotify={(msg) => notify(msg)}
              />
            )}
          </StageReveal>
        </ResizablePanel>
      </ResizablePanelGroup>

      <AddServerSheet
        open={serverSheetOpen}
        initialMode={serverSheetMode}
        editingServer={editingServer}
        existingServerNames={() => dock.servers().map((s) => s.name)}
        onClose={() => {
          serverSheetOpen.set(false);
          editingServer.set(null);
        }}
        onSaveServer={handleSaveServer}
        onImportJson={handleImportJson}
        onImportBackupContent={dock.importBackupContent}
      />

      <ToastBanner toast={toast} onDismiss={() => toast.set(null)} />
    </View>
  );
}

mount(App);
