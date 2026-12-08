import type { CallToolResult, McpGroup } from 'core';
import { Clipboard, colorScheme, effect, Scroll, signal, Text, View } from 'nsh';
import { Button, Collapsible, Popover, Tab, Tabs, TitleBar } from 'nsh/base';

import {
  colorTransitionStyle,
  glassHoverStyle,
  MOTION_DURATION,
  MOTION_SPRING,
  popoverMotionProps,
  pressActiveStyle,
  pressTransitionStyle,
  rowActiveStyle,
  rowHoverStyle,
  segmentedIndicatorStyle,
} from '../../motion';
import { buildMcpConfigJson, type ParsedTool, type ServerView } from '../../state/types';
import { pureGlassStyle, semanticPalette } from '../../theme';
import { AnimatedChevron } from '../../ui/AnimatedChevron';
import { AppSwitch } from '../../ui/AppSwitch';
import { CopyIcon } from '../../ui/CopyIcon';
import { glassTooltip } from '../../ui/GlassTooltip';
import { Icon } from '../../ui/Icon';
import { SpinningIcon } from '../../ui/SpinningIcon';
import { type StageDirection, StageReveal } from '../../ui/StageReveal';
import { StatusDot, statusLabel } from '../../ui/StatusDot';
import { createCopyState } from '../../ui/useCopyState';
import { ToolRunnerView } from './ToolRunnerView';

type DetailTab = 'tools' | 'prompts' | 'resources' | 'config';

const TAB_ORDER: Record<DetailTab, number> = {
  tools: 0,
  prompts: 1,
  resources: 2,
  config: 3,
};

export interface ServerInspectorProps {
  server: () => ServerView | null;
  hasAnyServers: () => boolean;
  groups: () => McpGroup[];
  busyServerIds: () => Record<number, boolean>;
  onOpenAdd: (mode: 'manual' | 'import') => void;
  onEditServer: (server: ServerView) => void;
  onToggle: (id: number, enabled: boolean) => void;
  onRefresh: (id: number) => void;
  onDelete: (id: number) => void;
  onToggleServerInGroup: (server: ServerView, groupId: string, included: boolean) => Promise<void>;
  onCopyConfig: (server: ServerView, maskSecrets?: boolean) => void;
  onCallTool: (
    serverId: number,
    toolName: string,
    args: Record<string, unknown>,
  ) => Promise<CallToolResult>;
  onClose: () => void;
  onNotify: (message: string) => void;
}

export function ServerInspector(props: ServerInspectorProps) {
  const activeTab = signal<DetailTab>('tools');
  const tabDirection = signal<StageDirection>('right');
  const stageDirection = signal<StageDirection>('up');
  const expandedTool = signal<string | null>(null);
  const activeRunnerTool = signal<ParsedTool | null>(null);
  const moreMenuOpen = signal(false);
  const togglingGroupId = signal<string | null>(null);
  const copyState = createCopyState(1400);

  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());

  const selectTab = (next: DetailTab) => {
    const prev = activeTab();
    if (next === prev) return;
    tabDirection.set(TAB_ORDER[next] > TAB_ORDER[prev] ? 'right' : 'left');
    activeTab.set(next);
  };

  const openRunnerTool = (tool: ParsedTool) => {
    stageDirection.set('forward');
    activeRunnerTool.set(tool);
  };

  const closeRunnerTool = () => {
    stageDirection.set('backward');
    activeRunnerTool.set(null);
  };

  // 切换服务时退出工具运行二级页面、收起展开项，并确保当前 Tab 对新服务有效
  let lastServerId: number | null = null;
  effect(() => {
    const srv = props.server();
    const id = srv?.id ?? null;
    if (id !== lastServerId) {
      lastServerId = id;
      stageDirection.set('up');
      activeRunnerTool.set(null);
      expandedTool.set(null);
      if (
        srv &&
        ((activeTab() === 'prompts' && srv.prompts.length === 0) ||
          (activeTab() === 'resources' && srv.resources.length === 0))
      ) {
        activeTab.set('tools');
      }
    }
  });

  // 如果当前正在调试的工具因刷新消失，安全退出二级页
  const currentRunnerTool = (): ParsedTool | null => {
    const srv = props.server();
    const target = activeRunnerTool();
    if (!srv || !target) return null;
    return srv.tools.find((t) => t.name === target.name) ?? null;
  };

  const handleCopyText = (text: string, label: string, key: string) => {
    void Clipboard.writeText(text);
    copyState.markCopied(key);
    props.onNotify(`已复制${label}`);
  };

  const handleToggleGroup = async (srv: ServerView, groupId: string, included: boolean) => {
    if (togglingGroupId()) return;
    togglingGroupId.set(groupId);
    try {
      await props.onToggleServerInGroup(srv, groupId, included);
    } finally {
      togglingGroupId.set(null);
    }
  };

  const renderTopToolbar = (srv: ServerView) => {
    const busy = () => Boolean(props.busyServerIds()[srv.id]) || srv.status === 'connecting';

    // 此刻没用的 Tab 不占位：始终保留「工具」和「配置」，有提示词/资源时才展示对应 Tab
    const tabs: Array<{ key: DetailTab; label: string }> = [
      { key: 'tools', label: srv.tools.length > 0 ? `工具 ${srv.tools.length}` : '工具' },
    ];
    if (srv.prompts.length > 0 || activeTab() === 'prompts') {
      tabs.push({ key: 'prompts', label: `提示词 ${srv.prompts.length}` });
    }
    if (srv.resources.length > 0 || activeTab() === 'resources') {
      tabs.push({ key: 'resources', label: `资源 ${srv.resources.length}` });
    }
    tabs.push({ key: 'config', label: '配置' });

    return (
      <View class="absolute top-0 left-0 right-0" style={{ pointerEvents: 'box-none' }}>
        <TitleBar class="h-[56px] w-full flex-row items-center justify-between gap-2 px-3">
          {/* 左侧：清晰的服务启停快捷按钮 */}
          <Button
            accessibilityLabel={srv.enabled ? '停用服务' : '启用服务'}
            disabled={busy()}
            onPress={() => props.onToggle(srv.id, !srv.enabled)}
            class="h-[34px] shrink-0 flex-row items-center gap-1.5 rounded-full px-2.5 disabled:opacity-45"
            style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
            hoverStyle={glassHoverStyle(dark())}
            activeStyle={pressActiveStyle(0.95)}
          >
            <Icon
              name={srv.enabled ? 'stop' : 'play'}
              size={srv.enabled ? 11 : 12.5}
              color={srv.enabled ? palette().iconSecondary : palette().brand}
            />
            <Text class="text-[12.5px] font-medium" style={{ color: palette().textPrimary }}>
              {srv.status === 'connecting' ? '连接中…' : srv.enabled ? '停用' : '启用'}
            </Text>
          </Button>

          {/* 居中：功能大胶囊（原生 Tabs 物理弹簧滑块） */}
          <Tabs
            orientation="horizontal"
            accessibilityLabel="服务详情分区"
            class="h-[36px] flex-row items-center gap-0.5 rounded-full px-1.5"
            style={pureGlassStyle({ fallbackBlur: 22 })}
            indicatorClass="inset-y-[4px] rounded-full"
            indicatorStyle={segmentedIndicatorStyle(dark())}
          >
            {tabs.map((item) => {
              const active = () => activeTab() === item.key;
              return (
                <Tab
                  selected={active()}
                  onPress={() => selectTab(item.key)}
                  class="h-[28px] items-center justify-center rounded-full px-2.5"
                  hoverStyle={active() ? undefined : rowHoverStyle(dark())}
                >
                  <Text
                    class="text-[12.5px]"
                    style={{
                      color: active() ? palette().textPrimary : palette().textSecondary,
                      fontWeight: active() ? '600' : '400',
                    }}
                  >
                    {item.label}
                  </Text>
                </Tab>
              );
            })}
          </Tabs>

          {/* 右侧：刷新 + 编辑 + 更多 + 收起详情 */}
          <View
            class="h-[36px] shrink-0 flex-row items-center rounded-full px-1"
            style={pureGlassStyle({ fallbackBlur: 22 })}
          >
            <Button
              accessibilityLabel={
                !srv.enabled
                  ? '启用并刷新'
                  : srv.status === 'error' || srv.status === 'stopped'
                    ? '重试连接'
                    : '刷新能力'
              }
              tooltip={glassTooltip(
                !srv.enabled
                  ? '启用并刷新'
                  : srv.status === 'error' || srv.status === 'stopped'
                    ? '重试连接'
                    : '刷新能力',
                'bottom',
              )}
              disabled={busy()}
              onPress={() => props.onRefresh(srv.id)}
              class="h-7 w-7 items-center justify-center rounded-full disabled:opacity-40"
              style={pressTransitionStyle()}
              hoverStyle={rowHoverStyle(dark())}
              activeStyle={pressActiveStyle(0.9)}
            >
              <SpinningIcon
                name="refresh"
                spinning={busy()}
                size={16.5}
                color={busy() ? palette().brand : palette().iconPrimary}
              />
            </Button>

            <Button
              accessibilityLabel="编辑配置"
              tooltip={glassTooltip('编辑配置', 'bottom')}
              onPress={() => props.onEditServer(srv)}
              class="h-7 w-7 items-center justify-center rounded-full"
              style={pressTransitionStyle()}
              hoverStyle={rowHoverStyle(dark())}
              activeStyle={pressActiveStyle(0.9)}
            >
              <Icon name="edit" size={16} color={palette().iconPrimary} />
            </Button>

            {(() => {
              const popMotion = () => popoverMotionProps('bottom');
              return (
                <Popover
                  open={moreMenuOpen()}
                  onOpenChange={(e) => moreMenuOpen.set(e.open)}
                  placement="bottom"
                  align="end"
                  offset={8}
                  popupClass="w-[188px] rounded-[14px] p-1.5"
                  popupStyle={[pureGlassStyle({ fallbackBlur: 26 }), popMotion().baseTransition]}
                  popupStartingStyle={popMotion().popupStartingStyle}
                  popupEndingStyle={popMotion().popupEndingStyle}
                  trigger={
                    <Button
                      accessibilityLabel="更多服务操作"
                      tooltip={glassTooltip('更多操作', 'bottom')}
                      class="h-7 w-7 items-center justify-center rounded-full"
                      style={pressTransitionStyle()}
                      hoverStyle={rowHoverStyle(dark())}
                      activeStyle={pressActiveStyle(0.9)}
                    >
                      <Icon name="more" size={18} color={palette().iconPrimary} />
                    </Button>
                  }
                >
                  <View class="flex-col gap-0.5">
                    <Button
                      onPress={() => {
                        moreMenuOpen.set(false);
                        props.onCopyConfig(srv, false);
                      }}
                      class="h-8 flex-row items-center gap-2 rounded-lg px-2.5"
                      style={colorTransitionStyle(MOTION_DURATION.fast)}
                      hoverStyle={rowHoverStyle(dark())}
                      activeStyle={rowActiveStyle(dark())}
                    >
                      <Icon name="copy" size={14} color={palette().iconSecondary} />
                      <Text class="text-[13px]" style={{ color: palette().textPrimary }}>
                        {srv.secretKeys.length > 0 ? '复制 JSON（含密钥）' : '复制 MCP JSON'}
                      </Text>
                    </Button>
                    {srv.secretKeys.length > 0 && (
                      <Button
                        onPress={() => {
                          moreMenuOpen.set(false);
                          props.onCopyConfig(srv, true);
                        }}
                        class="h-8 flex-row items-center gap-2 rounded-lg px-2.5"
                        style={colorTransitionStyle(MOTION_DURATION.fast)}
                        hoverStyle={rowHoverStyle(dark())}
                        activeStyle={rowActiveStyle(dark())}
                      >
                        <Icon name="copy" size={14} color={palette().iconSecondary} />
                        <Text class="text-[13px]" style={{ color: palette().textPrimary }}>
                          复制 JSON（已脱敏）
                        </Text>
                      </Button>
                    )}
                    <View class="my-1 h-[1px]" style={{ backgroundColor: palette().hairline }} />
                    <Button
                      onPress={() => {
                        moreMenuOpen.set(false);
                        props.onDelete(srv.id);
                      }}
                      class="h-8 flex-row items-center gap-2 rounded-lg px-2.5"
                      style={colorTransitionStyle(MOTION_DURATION.fast)}
                      hoverStyle={{ backgroundColor: palette().statusErrorBg }}
                    >
                      <Icon name="trash" size={14} color={palette().statusErrorDot} />
                      <Text class="text-[13px]" style={{ color: palette().statusErrorText }}>
                        删除此服务…
                      </Text>
                    </Button>
                  </View>
                </Popover>
              );
            })()}

            <Button
              accessibilityLabel="收起详情"
              tooltip={glassTooltip('收起详情', 'bottom')}
              onPress={props.onClose}
              class="h-7 w-7 items-center justify-center rounded-full"
              style={pressTransitionStyle()}
              hoverStyle={rowHoverStyle(dark())}
              activeStyle={pressActiveStyle(0.9)}
            >
              <Icon name="x" size={15} color={palette().iconSecondary} />
            </Button>
          </View>
        </TitleBar>
      </View>
    );
  };

  const stageKey = () => {
    const srv = props.server();
    const runner = currentRunnerTool();
    if (!srv) return 'empty';
    if (runner) return `runner:${srv.id}:${runner.name}`;
    return `detail:${srv.id}`;
  };

  return (
    <View class="relative flex-1 overflow-hidden" style={{ backgroundColor: palette().canvasBg }}>
      <StageReveal triggerKey={stageKey} direction={stageDirection} class="relative flex-1">
        {(() => {
          const srv = props.server();
          const runnerTool = currentRunnerTool();
          if (srv && runnerTool) {
            return (
              <ToolRunnerView
                server={() => props.server() ?? srv}
                tool={() => currentRunnerTool() ?? runnerTool}
                busy={() => {
                  const s = props.server();
                  return Boolean(s && (props.busyServerIds()[s.id] || s.status === 'connecting'));
                }}
                onConnectServer={(id) => props.onRefresh(id)}
                onBack={closeRunnerTool}
                onCallTool={props.onCallTool}
                onNotify={props.onNotify}
              />
            );
          }
          if (!srv) {
            return (
              /* 空状态：不渲染任何失效的工具栏，直接给出清晰的下一步引导 */
              <View class="flex-1 items-center justify-center px-10">
                <View class="max-w-[380px] flex-col items-center gap-3">
                  <Icon name="server" size={30} color={palette().textTertiary} />
                  <Text class="text-[16px] font-semibold" style={{ color: palette().textPrimary }}>
                    {props.hasAnyServers() ? '选择一项 MCP 服务查看详情' : '欢迎使用 MCPDock'}
                  </Text>
                  <Text
                    class="text-center text-[13px] leading-5"
                    style={{ color: palette().textSecondary }}
                  >
                    {props.hasAnyServers()
                      ? '在左侧列表点选服务，即可查看能力、调试工具或修改配置。'
                      : '把分散在各处的 MCP 服务统一托管在这里，再用左下角一个本地网关地址接入 Claude、Cursor 等全部客户端。'}
                  </Text>
                  {!props.hasAnyServers() && (
                    <View class="mt-2 flex-row items-center gap-2.5">
                      <Button
                        onPress={() => props.onOpenAdd('manual')}
                        class="h-[34px] flex-row items-center gap-1.5 rounded-full px-4"
                        style={[{ backgroundColor: palette().brand }, pressTransitionStyle()]}
                        hoverStyle={{ opacity: 0.92 }}
                        activeStyle={pressActiveStyle(0.96)}
                      >
                        <Icon name="plus" size={14.5} color="#ffffff" />
                        <Text class="text-[13px] font-semibold text-white">添加第一个服务</Text>
                      </Button>
                      <Button
                        onPress={() => props.onOpenAdd('import')}
                        class="h-[34px] flex-row items-center gap-1.5 rounded-full px-4"
                        style={[pureGlassStyle(), pressTransitionStyle()]}
                        hoverStyle={glassHoverStyle(dark())}
                        activeStyle={pressActiveStyle(0.96)}
                      >
                        <Icon name="download" size={14} color={palette().iconPrimary} />
                        <Text
                          class="text-[13px] font-medium"
                          style={{ color: palette().textPrimary }}
                        >
                          从 JSON 导入
                        </Text>
                      </Button>
                    </View>
                  )}
                </View>
              </View>
            );
          }
          const current = () => props.server() ?? srv;
          const busy = () =>
            Boolean(props.busyServerIds()[current().id]) || current().status === 'connecting';

          return (
            <View class="relative flex-1">
              <Scroll class="absolute inset-0" contentClass="pt-[64px] pb-10 px-9 gap-5 grow">
                {/* 顶部正中状态时间行 */}
                <View class="flex-row items-center justify-center gap-2">
                  <StatusDot status={current().status} size={7} />
                  <Text class="text-[12.5px]" style={{ color: palette().textTertiary }}>
                    {statusLabel(current().status)} ·{' '}
                    {current().transport === 'stdio' ? '本地 STDIO' : '远程 HTTP'} · 同步于{' '}
                    {current().lastSyncedLabel}
                  </Text>
                </View>

                {/* 大标题 + 等宽连接摘要 */}
                <View class="flex-col gap-2">
                  <Text
                    class="text-[22px] font-bold tracking-tight"
                    style={{ color: palette().textPrimary }}
                  >
                    {current().name}
                  </Text>

                  <View selectable class="flex-row items-center justify-between gap-3">
                    <Text
                      class="min-w-0 flex-1 text-[13.5px] leading-5"
                      style={{
                        color: palette().textSecondary,
                        fontFamily: 'SF Mono, Menlo, monospace',
                      }}
                    >
                      {current().summary}
                    </Text>
                    <Button
                      accessibilityLabel="复制连接命令或地址"
                      tooltip={glassTooltip('复制命令或地址', 'left')}
                      onPress={() => handleCopyText(current().summary, '连接命令', 'summary')}
                      class="h-7 w-7 shrink-0 items-center justify-center rounded-md"
                      style={pressTransitionStyle()}
                      hoverStyle={rowHoverStyle(dark())}
                      activeStyle={pressActiveStyle(0.9)}
                    >
                      <CopyIcon
                        copied={copyState.isCopied('summary')}
                        size={14}
                        color={palette().iconSecondary}
                      />
                    </Button>
                  </View>
                </View>

                {/* 连接异常诊断卡片（原生高度弹簧展开） */}
                <Collapsible
                  open={current().status === 'error' && Boolean(current().errorMessage)}
                  reveal
                  revealSpring={MOTION_SPRING.disclosure}
                  content={
                    current().errorMessage ? (
                      <View
                        class="flex-col gap-2.5 rounded-[12px] p-4"
                        style={{ backgroundColor: palette().statusErrorBg }}
                      >
                        <View class="flex-row items-center justify-between gap-2">
                          <View class="flex-row items-center gap-2">
                            <Icon name="alert" size={15.5} color={palette().statusErrorDot} />
                            <Text
                              class="text-[13.5px] font-semibold"
                              style={{ color: palette().statusErrorText }}
                            >
                              上游连接失败
                            </Text>
                          </View>
                          <View class="flex-row items-center gap-1.5">
                            <Button
                              onPress={() => props.onEditServer(current())}
                              class="h-[30px] flex-row items-center gap-1.5 rounded-full px-3"
                              style={[pureGlassStyle(), pressTransitionStyle()]}
                              hoverStyle={glassHoverStyle(dark())}
                              activeStyle={pressActiveStyle(0.96)}
                            >
                              <Icon name="edit" size={12.5} color={palette().iconPrimary} />
                              <Text
                                class="text-[12px] font-medium"
                                style={{ color: palette().textPrimary }}
                              >
                                检查配置
                              </Text>
                            </Button>
                            <Button
                              disabled={busy()}
                              onPress={() => props.onRefresh(current().id)}
                              class="h-[30px] flex-row items-center gap-1.5 rounded-full px-3.5 disabled:opacity-45"
                              style={[pureGlassStyle(), pressTransitionStyle()]}
                              hoverStyle={glassHoverStyle(dark())}
                              activeStyle={pressActiveStyle(0.96)}
                            >
                              <SpinningIcon
                                name="refresh"
                                spinning={busy()}
                                size={13}
                                color={palette().iconPrimary}
                              />
                              <Text
                                class="text-[12px] font-medium"
                                style={{ color: palette().textPrimary }}
                              >
                                {busy() ? '重试中…' : '重试连接'}
                              </Text>
                            </Button>
                          </View>
                        </View>
                        <View selectable>
                          <Text
                            class="text-[12.5px] leading-5"
                            style={{
                              color: palette().statusErrorText,
                              fontFamily: 'SF Mono, Menlo, monospace',
                            }}
                          >
                            {current().errorMessage}
                          </Text>
                        </View>
                      </View>
                    ) : (
                      <View />
                    )
                  }
                />

                <View class="h-[1px]" style={{ backgroundColor: palette().hairline }} />

                <StageReveal triggerKey={activeTab} direction={tabDirection} class="flex-col">
                  {/* Tab 1：工具列表（点击运行进入二级页面） */}
                  {activeTab() === 'tools' &&
                    (current().tools.length === 0 ? (
                      <View class="py-12 items-center gap-2">
                        <Text class="text-[13.5px]" style={{ color: palette().textTertiary }}>
                          {current().status === 'connecting'
                            ? '正在连接并发现可用工具…'
                            : !current().enabled
                              ? '当前服务已停用，启用后将自动发现工具'
                              : '当前服务尚未发现可用工具'}
                        </Text>
                        {!current().enabled && (
                          <Button
                            disabled={busy()}
                            onPress={() => props.onToggle(current().id, true)}
                            class="mt-1 h-8 flex-row items-center gap-1.5 rounded-full px-3.5"
                            style={[
                              { backgroundColor: palette().brandSoft },
                              pressTransitionStyle(),
                            ]}
                            hoverStyle={{ opacity: 0.9 }}
                            activeStyle={pressActiveStyle(0.96)}
                          >
                            <Icon name="play" size={11.5} color={palette().brandText} />
                            <Text
                              class="text-[12.5px] font-semibold"
                              style={{ color: palette().brandText }}
                            >
                              启用并连接
                            </Text>
                          </Button>
                        )}
                      </View>
                    ) : (
                      <View class="flex-col">
                        {current().tools.map((tool, tidx) => {
                          const isOpen = () => expandedTool() === tool.name;

                          return (
                            <View class="flex-col">
                              {tidx > 0 && (
                                <View
                                  class="h-[1px]"
                                  style={{ backgroundColor: palette().hairline }}
                                />
                              )}

                              <View class="w-full flex-row items-center justify-between gap-3 py-3">
                                <Button
                                  onPress={() => expandedTool.set(isOpen() ? null : tool.name)}
                                  class="min-w-0 flex-1 flex-row items-start gap-2.5 overflow-hidden"
                                >
                                  <View class="pt-1">
                                    <AnimatedChevron
                                      open={isOpen()}
                                      size={14}
                                      color={palette().textTertiary}
                                    />
                                  </View>
                                  <View class="min-w-0 flex-1 flex-col gap-1 overflow-hidden">
                                    <View class="flex-row items-center gap-2">
                                      <Text
                                        class="min-w-0 shrink text-[14px] font-semibold"
                                        style={{
                                          color: palette().textPrimary,
                                          fontFamily: 'SF Mono, Menlo, monospace',
                                          numberOfLines: 1,
                                        }}
                                      >
                                        {tool.name}
                                      </Text>
                                      {tool.params.length > 0 && (
                                        <Text
                                          class="shrink-0 text-[11.5px]"
                                          style={{ color: palette().textTertiary }}
                                        >
                                          {tool.params.length} 参数
                                        </Text>
                                      )}
                                    </View>
                                    {tool.description.length > 0 && (
                                      <Text
                                        class="min-w-0 text-[13px] leading-5"
                                        style={{
                                          color: palette().textSecondary,
                                          numberOfLines: isOpen() ? 5 : 2,
                                        }}
                                      >
                                        {tool.description}
                                      </Text>
                                    )}
                                  </View>
                                </Button>

                                <Button
                                  accessibilityLabel={`调试 ${tool.name}`}
                                  onPress={() => openRunnerTool(tool)}
                                  class="h-[30px] shrink-0 flex-row items-center gap-1.5 rounded-full px-3"
                                  style={[pureGlassStyle(), pressTransitionStyle()]}
                                  hoverStyle={glassHoverStyle(dark())}
                                  activeStyle={pressActiveStyle(0.95)}
                                >
                                  <Icon name="play" size={11.5} color={palette().iconPrimary} />
                                  <Text
                                    class="text-[12.5px] font-medium"
                                    style={{ color: palette().textPrimary }}
                                  >
                                    调试
                                  </Text>
                                </Button>
                              </View>

                              <Collapsible
                                open={isOpen()}
                                reveal
                                revealSpring={MOTION_SPRING.disclosure}
                                content={
                                  <View class="flex-col gap-3 pb-4 pl-6">
                                    <View
                                      class="flex-col gap-2 rounded-[10px] p-3.5"
                                      style={{ backgroundColor: palette().groupedSurface }}
                                    >
                                      <Text
                                        class="text-[11.5px] font-semibold"
                                        style={{ color: palette().textTertiary }}
                                      >
                                        输入参数定义
                                      </Text>
                                      {tool.params.length === 0 ? (
                                        <Text
                                          class="text-[12.5px]"
                                          style={{ color: palette().textTertiary }}
                                        >
                                          无需输入参数
                                        </Text>
                                      ) : (
                                        tool.params.map((param) => (
                                          <View class="flex-row items-baseline justify-between gap-4">
                                            <View class="flex-row items-center gap-1.5">
                                              <Text
                                                class="text-[12.5px] font-medium"
                                                style={{
                                                  color: palette().textPrimary,
                                                  fontFamily: 'SF Mono, Menlo, monospace',
                                                }}
                                              >
                                                {param.name}
                                              </Text>
                                              {param.required && (
                                                <Text
                                                  class="text-[12px] font-bold"
                                                  style={{ color: palette().statusErrorDot }}
                                                >
                                                  *
                                                </Text>
                                              )}
                                              <Text
                                                class="text-[11.5px]"
                                                style={{
                                                  color: palette().textTertiary,
                                                  fontFamily: 'SF Mono, Menlo, monospace',
                                                }}
                                              >
                                                {param.type}
                                              </Text>
                                            </View>
                                            <Text
                                              class="min-w-0 flex-1 text-right text-[12.5px]"
                                              style={{
                                                color: palette().textSecondary,
                                                numberOfLines: 2,
                                              }}
                                            >
                                              {param.description}
                                            </Text>
                                          </View>
                                        ))
                                      )}
                                    </View>
                                  </View>
                                }
                              />
                            </View>
                          );
                        })}
                      </View>
                    ))}

                  {/* Tab 2：提示词 */}
                  {activeTab() === 'prompts' &&
                    (current().prompts.length === 0 ? (
                      <View class="py-12 items-center">
                        <Text class="text-[13.5px]" style={{ color: palette().textTertiary }}>
                          当前服务未暴露提示词模板
                        </Text>
                      </View>
                    ) : (
                      <View class="flex-col">
                        {current().prompts.map((prompt, pidx) => (
                          <View class="flex-col">
                            {pidx > 0 && (
                              <View
                                class="h-[1px]"
                                style={{ backgroundColor: palette().hairline }}
                              />
                            )}
                            <View class="flex-col gap-1.5 py-3">
                              <Text
                                class="text-[14px] font-semibold"
                                style={{
                                  color: palette().textPrimary,
                                  fontFamily: 'SF Mono, Menlo, monospace',
                                }}
                              >
                                {prompt.name}
                              </Text>
                              {prompt.description.length > 0 && (
                                <Text
                                  class="text-[13px] leading-5"
                                  style={{ color: palette().textSecondary }}
                                >
                                  {prompt.description}
                                </Text>
                              )}
                              {prompt.arguments.length > 0 && (
                                <View class="mt-1 flex-row flex-wrap gap-1.5">
                                  {prompt.arguments.map((arg) => (
                                    <View
                                      class="rounded-md px-2 py-0.5"
                                      style={{ backgroundColor: palette().groupedSurface }}
                                    >
                                      <Text
                                        class="text-[11.5px]"
                                        style={{
                                          color: palette().textSecondary,
                                          fontFamily: 'SF Mono, Menlo, monospace',
                                        }}
                                      >
                                        {arg.name}
                                        {arg.required ? '*' : ''}
                                      </Text>
                                    </View>
                                  ))}
                                </View>
                              )}
                            </View>
                          </View>
                        ))}
                      </View>
                    ))}

                  {/* Tab 3：资源 */}
                  {activeTab() === 'resources' &&
                    (current().resources.length === 0 ? (
                      <View class="py-12 items-center">
                        <Text class="text-[13.5px]" style={{ color: palette().textTertiary }}>
                          当前服务未暴露可读资源
                        </Text>
                      </View>
                    ) : (
                      <View class="flex-col">
                        {current().resources.map((res, ridx) => (
                          <View class="flex-col">
                            {ridx > 0 && (
                              <View
                                class="h-[1px]"
                                style={{ backgroundColor: palette().hairline }}
                              />
                            )}
                            <View class="flex-col gap-1 py-3">
                              <View class="flex-row items-center justify-between gap-2">
                                <Text
                                  class="min-w-0 shrink text-[14px] font-semibold"
                                  style={{ color: palette().textPrimary, numberOfLines: 1 }}
                                >
                                  {res.name}
                                </Text>
                                {res.mimeType.length > 0 && (
                                  <Text
                                    class="shrink-0 text-[11.5px]"
                                    style={{
                                      color: palette().textTertiary,
                                      fontFamily: 'SF Mono, Menlo, monospace',
                                    }}
                                  >
                                    {res.mimeType}
                                  </Text>
                                )}
                              </View>
                              <View selectable>
                                <Text
                                  class="text-[12.5px]"
                                  style={{
                                    color: palette().textSecondary,
                                    fontFamily: 'SF Mono, Menlo, monospace',
                                  }}
                                >
                                  {res.uri}
                                </Text>
                              </View>
                              {res.description.length > 0 && (
                                <Text
                                  class="text-[12.5px] leading-5"
                                  style={{ color: palette().textTertiary }}
                                >
                                  {res.description}
                                </Text>
                              )}
                            </View>
                          </View>
                        ))}
                      </View>
                    ))}

                  {/* Tab 4：配置详情 + 所属分组快捷管理 */}
                  {activeTab() === 'config' && (
                    <View class="flex-col gap-4">
                      <View
                        class="flex-col gap-3 rounded-[12px] p-4"
                        style={{ backgroundColor: palette().groupedSurface }}
                      >
                        <View selectable class="flex-col gap-1">
                          <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                            {current().transport === 'stdio' ? '执行命令与参数' : '远程端点 URL'}
                          </Text>
                          <Text
                            class="text-[13px] leading-5"
                            style={{
                              color: palette().textPrimary,
                              fontFamily: 'SF Mono, Menlo, monospace',
                            }}
                          >
                            {current().summary}
                          </Text>
                        </View>

                        {current().secretKeys.length > 0 && (
                          <View
                            class="flex-col gap-1.5 pt-3"
                            style={{ borderTopWidth: 1, borderColor: palette().hairline }}
                          >
                            <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                              {current().transport === 'stdio'
                                ? '环境变量（界面已脱敏）'
                                : 'HTTP 请求头（界面已脱敏）'}
                            </Text>
                            <View class="flex-row flex-wrap gap-3">
                              {current().secretKeys.map((k) => (
                                <Text
                                  class="text-[12.5px]"
                                  style={{
                                    color: palette().textSecondary,
                                    fontFamily: 'SF Mono, Menlo, monospace',
                                  }}
                                >
                                  {k}=••••••
                                </Text>
                              ))}
                            </View>
                          </View>
                        )}
                      </View>

                      {/* 所属分组：无需切去分组页即可一键加入/移出 */}
                      {props.groups().length > 0 && (
                        <View
                          class="flex-col gap-2.5 rounded-[12px] p-4"
                          style={{ backgroundColor: palette().groupedSurface }}
                        >
                          <View class="flex-row items-center justify-between">
                            <Text
                              class="text-[12.5px] font-semibold"
                              style={{ color: palette().textPrimary }}
                            >
                              所属服务分组
                            </Text>
                            <Text class="text-[11.5px]" style={{ color: palette().textTertiary }}>
                              即时生效，不断开已有连接
                            </Text>
                          </View>
                          <View class="flex-col gap-2">
                            {props.groups().map((group) => {
                              const included = () =>
                                group.config.servers.some((s) => s.serverId === current().id);
                              return (
                                <View class="flex-row items-center justify-between gap-2 py-0.5">
                                  <View class="min-w-0 flex-1 flex-row items-center gap-2">
                                    <Icon name="folder" size={14} color={palette().brand} />
                                    <Text
                                      class="min-w-0 shrink text-[13px] font-medium"
                                      style={{ color: palette().textPrimary, numberOfLines: 1 }}
                                    >
                                      {group.name}
                                    </Text>
                                    <Text
                                      class="min-w-0 shrink text-[11.5px]"
                                      style={{
                                        color: palette().textTertiary,
                                        fontFamily: 'SF Mono, Menlo, monospace',
                                        numberOfLines: 1,
                                      }}
                                    >
                                      /mcp/{encodeURIComponent(group.name)}
                                    </Text>
                                  </View>
                                  <AppSwitch
                                    checked={included()}
                                    disabled={togglingGroupId() === group.id}
                                    accessibilityLabel={`在分组 ${group.name} 中包含 ${current().name}`}
                                    onChange={(checked) =>
                                      void handleToggleGroup(current(), group.id, checked)
                                    }
                                  />
                                </View>
                              );
                            })}
                          </View>
                        </View>
                      )}

                      <View class="flex-row flex-wrap justify-end gap-2">
                        <Button
                          onPress={() => props.onEditServer(current())}
                          class="h-[32px] flex-row items-center gap-1.5 rounded-full px-3.5"
                          style={[pureGlassStyle(), pressTransitionStyle()]}
                          hoverStyle={glassHoverStyle(dark())}
                          activeStyle={pressActiveStyle(0.95)}
                        >
                          <Icon name="edit" size={13.5} color={palette().iconPrimary} />
                          <Text
                            class="text-[12.5px] font-medium"
                            style={{ color: palette().textPrimary }}
                          >
                            编辑配置
                          </Text>
                        </Button>

                        {current().secretKeys.length > 0 && (
                          <Button
                            onPress={() =>
                              handleCopyText(
                                buildMcpConfigJson(current(), { maskSecrets: true }),
                                '脱敏 MCP JSON',
                                'maskedConfig',
                              )
                            }
                            class="h-[32px] flex-row items-center gap-1.5 rounded-full px-3.5"
                            style={[pureGlassStyle(), pressTransitionStyle()]}
                            hoverStyle={glassHoverStyle(dark())}
                            activeStyle={pressActiveStyle(0.95)}
                          >
                            <CopyIcon
                              copied={copyState.isCopied('maskedConfig')}
                              size={13.5}
                              color={palette().iconPrimary}
                            />
                            <Text
                              class="text-[12.5px] font-medium"
                              style={{ color: palette().textPrimary }}
                            >
                              复制脱敏 JSON
                            </Text>
                          </Button>
                        )}

                        <Button
                          onPress={() => {
                            props.onCopyConfig(current(), false);
                            copyState.markCopied('fullConfig');
                          }}
                          class="h-[32px] flex-row items-center gap-1.5 rounded-full px-3.5"
                          style={[pureGlassStyle(), pressTransitionStyle()]}
                          hoverStyle={glassHoverStyle(dark())}
                          activeStyle={pressActiveStyle(0.95)}
                        >
                          <CopyIcon
                            copied={copyState.isCopied('fullConfig')}
                            size={13.5}
                            color={palette().iconPrimary}
                          />
                          <Text
                            class="text-[12.5px] font-medium"
                            style={{ color: palette().textPrimary }}
                          >
                            {current().secretKeys.length > 0
                              ? '复制 JSON（含密钥）'
                              : '复制 MCP JSON'}
                          </Text>
                        </Button>
                      </View>
                    </View>
                  )}
                </StageReveal>
              </Scroll>

              {renderTopToolbar(current())}
            </View>
          );
        })()}
      </StageReveal>
    </View>
  );
}
