import { colorScheme, platform, Scroll, signal, Text, View } from 'nsh';
import {
  Button,
  Collapsible,
  ContextMenu,
  Input,
  MenuItem,
  MenuSeparator,
  Popover,
  TitleBar,
} from 'nsh/base';

import {
  colorTransitionStyle,
  contextMenuMotionProps,
  glassHoverStyle,
  inputFocusStyle,
  MOTION_DURATION,
  MOTION_SPRING,
  popoverMotionProps,
  pressActiveStyle,
  pressTransitionStyle,
  rowActiveStyle,
  rowHoverStyle,
} from '../../motion';
import { formatShortcut, type ServerView } from '../../state/types';
import { pureGlassStyle, semanticPalette } from '../../theme';
import { AnimatedCount } from '../../ui/AnimatedCount';
import { AppSwitch } from '../../ui/AppSwitch';
import { glassTooltip } from '../../ui/GlassTooltip';
import { Icon } from '../../ui/Icon';
import { StatusDot, statusLabel } from '../../ui/StatusDot';
import type { SmartFilter } from './Sidebar';

export interface ServerListPaneProps {
  servers: () => ServerView[];
  filteredServers: () => ServerView[];
  filter: () => SmartFilter;
  selectedId: () => number | null;
  busyServerIds: () => Record<number, boolean>;
  searchOpen: () => boolean;
  searchQuery: () => string;
  sidebarVisible: () => boolean;
  wide?: () => boolean;
  onSelectServer: (id: number) => void;
  onToggleSearch: () => void;
  onChangeSearch: (query: string) => void;
  onCloseSearch: () => void;
  onResetFilter: () => void;
  onToggleSidebar: () => void;
  onToggleServer: (id: number, enabled: boolean) => void;
  onRefreshServer: (id: number) => void;
  onRefreshAll: () => void;
  onEditServer: (server: ServerView) => void;
  onDeleteServer: (id: number) => void;
  onOpenAdd: (mode: 'manual' | 'import') => void;
  onCopyConfig: (server: ServerView) => void;
}

const FILTER_TITLES: Record<SmartFilter, string> = {
  all: '全部服务',
  running: '运行中',
  error: '连接异常',
  disabled: '已停用',
  stdio: '本地 STDIO',
  http: '远程 HTTP',
};

interface ServerSection {
  title: string;
  items: ServerView[];
}

export function ServerListPane(props: ServerListPaneProps) {
  const menuOpen = signal(false);
  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());
  const isWide = () => props.wide?.() ?? false;
  const zeroBg = () => (dark() ? 'rgba(255, 255, 255, 0)' : 'rgba(0, 0, 0, 0)');

  /** 在“全部服务”下按状态自然分段 */
  const sections = (): ServerSection[] => {
    const list = props.filteredServers();
    if (props.filter() !== 'all') {
      return list.length > 0 ? [{ title: '', items: list }] : [];
    }
    const errored = list.filter((s) => s.status === 'error');
    const active = list.filter((s) => s.status === 'running' || s.status === 'connecting');
    const disabled = list.filter((s) => s.status === 'disabled' || s.status === 'stopped');
    const result: ServerSection[] = [];
    if (errored.length > 0) result.push({ title: '需要处理', items: errored });
    if (active.length > 0) result.push({ title: '运行中', items: active });
    if (disabled.length > 0) result.push({ title: '已停用', items: disabled });
    return result;
  };

  return (
    <View class="relative flex-1 overflow-hidden" style={{ backgroundColor: palette().listPaneBg }}>
      <Scroll
        class="absolute inset-0"
        contentClass={
          props.searchOpen()
            ? isWide()
              ? 'pt-[108px] pb-8 px-6 grow'
              : 'pt-[104px] pb-6 px-2.5 grow'
            : isWide()
              ? 'pt-[64px] pb-8 px-6 grow'
              : 'pt-[60px] pb-6 px-2.5 grow'
        }
      >
        {props.servers().length === 0 ? (
          <View class="mx-auto max-w-[440px] flex-1 items-center justify-center px-6 py-16">
            <Icon name="server" size={30} color={palette().textTertiary} />
            <Text class="mt-3.5 text-[16px] font-semibold" style={{ color: palette().textPrimary }}>
              欢迎使用 MCPDock
            </Text>
            <Text
              class="mt-2 text-center text-[13px] leading-5"
              style={{ color: palette().textSecondary }}
            >
              把分散在各处的 MCP 服务统一托管在这里，再用左下角一个本地网关地址接入 Claude、Cursor
              等全部客户端。
            </Text>
            <View class="mt-5 flex-row items-center gap-2.5">
              <Button
                onPress={() => props.onOpenAdd('manual')}
                class="h-[34px] flex-row items-center gap-1.5 rounded-full px-4"
                style={[{ backgroundColor: palette().brand }, pressTransitionStyle()]}
                hoverStyle={{ opacity: 0.92 }}
                activeStyle={pressActiveStyle(0.96)}
              >
                <Icon name="plus" size={14.5} color="#ffffff" />
                <Text class="text-[13px] font-semibold text-white">新建服务</Text>
              </Button>
              <Button
                onPress={() => props.onOpenAdd('import')}
                class="h-[34px] flex-row items-center gap-1.5 rounded-full px-4"
                style={[pureGlassStyle(), pressTransitionStyle()]}
                hoverStyle={glassHoverStyle(dark())}
                activeStyle={pressActiveStyle(0.96)}
              >
                <Icon name="download" size={14} color={palette().iconPrimary} />
                <Text class="text-[13px] font-medium" style={{ color: palette().textPrimary }}>
                  导入配置
                </Text>
              </Button>
            </View>
          </View>
        ) : props.filteredServers().length === 0 ? (
          <View class="flex-1 items-center justify-center px-6 py-16">
            <Icon name="search" size={22} color={palette().textTertiary} />
            <Text class="mt-2.5 text-[13.5px] font-medium" style={{ color: palette().textPrimary }}>
              无匹配结果
            </Text>
            <Button
              onPress={props.onResetFilter}
              class="mt-3 h-7 rounded-full px-3"
              style={[pureGlassStyle(), pressTransitionStyle()]}
              hoverStyle={glassHoverStyle(dark())}
              activeStyle={pressActiveStyle(0.96)}
            >
              <Text class="text-[12px]" style={{ color: palette().textPrimary }}>
                显示全部
              </Text>
            </Button>
          </View>
        ) : (
          <View class={isWide() ? 'mx-auto w-full max-w-[700px] flex-col gap-3.5' : 'flex-col gap-3'}>
            {sections().map((section) => (
              <View class="flex-col">
                {section.title.length > 0 && (
                  <Text
                    class="px-3 pb-1.5 pt-1 text-[12px] font-semibold"
                    style={{ color: palette().textTertiary }}
                  >
                    {section.title}
                  </Text>
                )}

                {section.items.map((server, idx) => {
                  const isSelected = () => props.selectedId() === server.id;
                  const nextIsSelected = () =>
                    idx < section.items.length - 1 &&
                    props.selectedId() === section.items[idx + 1].id;
                  const showDivider = () =>
                    idx < section.items.length - 1 && !isSelected() && !nextIsSelected();
                  const busy = () =>
                    Boolean(props.busyServerIds()[server.id]) || server.status === 'connecting';
                  const ctxMotion = () => contextMenuMotionProps();

                  return (
                    <View class="flex-col">
                      <ContextMenu
                        popupClass="min-w-[176px] rounded-[12px] p-1"
                        popupStyle={[
                          pureGlassStyle({ fallbackBlur: 24 }),
                          ctxMotion().baseTransition,
                        ]}
                        popupStartingStyle={ctxMotion().popupStartingStyle}
                        popupEndingStyle={ctxMotion().popupEndingStyle}
                        trigger={
                          <View
                            class={
                              isWide()
                                ? 'flex-row items-center gap-3 rounded-[12px] px-4 py-3'
                                : 'flex-row items-center gap-2 rounded-[11px] pl-3.5 pr-2.5 py-2.5'
                            }
                            style={[
                              {
                                backgroundColor: isSelected()
                                  ? palette().noteSelectedBg
                                  : zeroBg(),
                              },
                              colorTransitionStyle(MOTION_DURATION.fast),
                            ]}
                            hoverStyle={isSelected() ? undefined : rowHoverStyle(dark())}
                          >
                            {/* 左侧主点击区：选中服务 */}
                            <View
                              role="button"
                              onPress={() => props.onSelectServer(server.id)}
                              class="min-w-0 flex-1 flex-col gap-1"
                            >
                              {/* 第 1 行：状态点 + 服务名 */}
                              <View class="flex-row items-center gap-2">
                                <StatusDot status={server.status} size={7.5} />
                                <Text
                                  class="min-w-0 flex-1 text-[14px] font-semibold"
                                  style={{
                                    color: palette().textPrimary,
                                    opacity: server.enabled ? 1 : 0.48,
                                    numberOfLines: 1,
                                  }}
                                >
                                  {server.name}
                                </Text>
                              </View>

                              {/* 第 2 行：状态/传输 + 工具数 + 宽屏摘要 */}
                              <View class="flex-row items-baseline gap-1.5 pl-[15.5px]">
                                <Text
                                  class="shrink-0 text-[11.5px]"
                                  style={{
                                    color:
                                      server.status === 'error'
                                        ? palette().statusErrorText
                                        : server.status === 'running'
                                          ? palette().statusRunningText
                                          : server.status === 'connecting'
                                            ? palette().statusConnectingText
                                            : palette().textTertiary,
                                  }}
                                >
                                  {statusLabel(server.status)}
                                </Text>
                                <Text
                                  class="shrink-0 text-[11.5px]"
                                  style={{ color: palette().textTertiary }}
                                >
                                  · {server.transport === 'stdio' ? 'STDIO' : 'HTTP'}
                                  {server.tools.length > 0 ? ` · ${server.tools.length} 工具` : ''}
                                </Text>
                                {isWide() && server.summary && server.status !== 'error' && (
                                  <Text
                                    class="min-w-0 flex-1 text-[11.5px]"
                                    style={{
                                      color: palette().textTertiary,
                                      fontFamily: 'SF Mono, Menlo, monospace',
                                      numberOfLines: 1,
                                    }}
                                  >
                                    · {server.summary}
                                  </Text>
                                )}
                              </View>

                              {server.status === 'error' && server.errorMessage && (
                                <Text
                                  class="pl-[15.5px] text-[11.5px]"
                                  style={{
                                    color: palette().statusErrorText,
                                    numberOfLines: 1,
                                  }}
                                >
                                  {server.errorMessage}
                                </Text>
                              )}
                            </View>

                            {/* 右侧高频快捷启停开关 + 宽屏展开提示箭头 */}
                            <View class="shrink-0 flex-row items-center gap-2.5">
                              <AppSwitch
                                checked={server.enabled}
                                disabled={busy()}
                                accessibilityLabel={
                                  server.enabled ? `停用 ${server.name}` : `启用 ${server.name}`
                                }
                                onChange={(checked) => props.onToggleServer(server.id, checked)}
                              />
                              {isWide() && (
                                <Icon
                                  name="chevron-right"
                                  size={14}
                                  color={palette().textTertiary}
                                />
                              )}
                            </View>
                          </View>
                        }
                      >
                        <View class="flex-col gap-0.5">
                          <MenuItem
                            disabled={busy()}
                            onSelect={() => props.onRefreshServer(server.id)}
                            class="flex-row items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-secondary"
                          >
                            <Icon name="refresh" size={13.5} color={palette().iconSecondary} />
                            <Text class="text-[13px]" style={{ color: palette().textPrimary }}>
                              {!server.enabled
                                ? '启用并连接'
                                : server.status === 'error' || server.status === 'stopped'
                                  ? '重试连接'
                                  : '刷新能力'}
                            </Text>
                          </MenuItem>
                          <MenuItem
                            disabled={busy()}
                            onSelect={() => props.onToggleServer(server.id, !server.enabled)}
                            class="flex-row items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-secondary"
                          >
                            <Icon
                              name={server.enabled ? 'stop' : 'play'}
                              size={12}
                              color={palette().iconSecondary}
                            />
                            <Text class="text-[13px]" style={{ color: palette().textPrimary }}>
                              {server.enabled ? '停用服务' : '启用服务'}
                            </Text>
                          </MenuItem>
                          <MenuItem
                            onSelect={() => props.onEditServer(server)}
                            class="flex-row items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-secondary"
                          >
                            <Icon name="edit" size={13.5} color={palette().iconSecondary} />
                            <Text class="text-[13px]" style={{ color: palette().textPrimary }}>
                              编辑配置…
                            </Text>
                          </MenuItem>
                          <MenuItem
                            onSelect={() => props.onCopyConfig(server)}
                            class="flex-row items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-secondary"
                          >
                            <Icon name="copy" size={13.5} color={palette().iconSecondary} />
                            <Text class="text-[13px]" style={{ color: palette().textPrimary }}>
                              复制 MCP JSON
                            </Text>
                          </MenuItem>
                          <MenuSeparator
                            class="my-1 h-[1px]"
                            style={{ backgroundColor: palette().hairline }}
                          />
                          <MenuItem
                            destructive
                            onSelect={() => props.onDeleteServer(server.id)}
                            class="flex-row items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-destructive/10"
                          >
                            <Icon name="trash" size={13.5} color={palette().statusErrorDot} />
                            <Text class="text-[13px]" style={{ color: palette().statusErrorText }}>
                              删除服务…
                            </Text>
                          </MenuItem>
                        </View>
                      </ContextMenu>

                      {idx < section.items.length - 1 && (
                        <View
                          class="mx-3.5 h-[1px]"
                          style={[
                            {
                              backgroundColor: palette().hairline,
                              opacity: showDivider() ? 1 : 0,
                            },
                            colorTransitionStyle(MOTION_DURATION.fast),
                          ]}
                        />
                      )}
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
        )}
      </Scroll>

      {/* 上层悬浮顶栏：统一将「搜索」「新建 +」「更多」收口在中栏顶栏 */}
      <View
        class="absolute top-0 left-0 right-0 flex-col"
        style={{
          pointerEvents: 'box-none',
        }}
      >
        <TitleBar
          class="h-[56px] flex-row items-center justify-between gap-2 px-3.5"
          style={
            platform.os === 'macos' && !props.sidebarVisible() ? { paddingLeft: 84 } : undefined
          }
        >
          <View class="min-w-0 flex-1 flex-row items-center gap-2">
            {!props.sidebarVisible() && (
              <Button
                accessibilityLabel="展开侧边栏"
                tooltip={glassTooltip(formatShortcut('展开侧边栏 (⌘\\)'), 'bottom')}
                onPress={props.onToggleSidebar}
                class="h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full"
                style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
                hoverStyle={glassHoverStyle(dark())}
                activeStyle={pressActiveStyle(0.92)}
              >
                <Icon name="panel-left" size={19} color={palette().iconPrimary} />
              </Button>
            )}

            <View class="min-w-0 flex-1 flex-col">
              <Text
                class="min-w-0 shrink text-[15px] font-semibold leading-[19px]"
                style={{ color: palette().textPrimary, numberOfLines: 1 }}
              >
                {FILTER_TITLES[props.filter()]}
              </Text>
              <AnimatedCount
                value={props.filteredServers().length}
                suffix=" 个服务"
                class="text-[12px] leading-[16px]"
                color={palette().textTertiary}
              />
            </View>
          </View>

          <View class="shrink-0 flex-row items-center gap-1.5">
            {props.servers().length > 0 && (
              <Button
                accessibilityLabel="搜索服务"
                tooltip={glassTooltip(formatShortcut('搜索服务 (⌘F)'), 'bottom')}
                onPress={props.onToggleSearch}
                class="h-[34px] w-[34px] items-center justify-center rounded-full"
                style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
                hoverStyle={glassHoverStyle(dark())}
                activeStyle={pressActiveStyle(0.92)}
              >
                <Icon
                  name="search"
                  size={17}
                  color={props.searchOpen() ? palette().brand : palette().iconPrimary}
                />
              </Button>
            )}

            <Button
              accessibilityLabel="新建服务"
              tooltip={glassTooltip(formatShortcut('新建 MCP 服务 (⌘N)'), 'bottom')}
              onPress={() => props.onOpenAdd('manual')}
              class="h-[34px] w-[34px] items-center justify-center rounded-full"
              style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
              hoverStyle={glassHoverStyle(dark())}
              activeStyle={pressActiveStyle(0.92)}
            >
              <Icon name="plus" size={18.5} color={palette().iconPrimary} />
            </Button>

            {(() => {
              const popMotion = () => popoverMotionProps('bottom');
              return (
                <Popover
                  open={menuOpen()}
                  onOpenChange={(e) => menuOpen.set(e.open)}
                  placement="bottom"
                  align="end"
                  offset={8}
                  popupClass="w-[176px] rounded-[14px] p-1.5"
                  popupStyle={[pureGlassStyle({ fallbackBlur: 26 }), popMotion().baseTransition]}
                  popupStartingStyle={popMotion().popupStartingStyle}
                  popupEndingStyle={popMotion().popupEndingStyle}
                  trigger={
                    <Button
                      accessibilityLabel="更多列表操作"
                      tooltip={glassTooltip('更多列表操作', 'bottom')}
                      class="h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full"
                      style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
                      hoverStyle={glassHoverStyle(dark())}
                      activeStyle={pressActiveStyle(0.92)}
                    >
                      <Icon name="more" size={18.5} color={palette().iconPrimary} />
                    </Button>
                  }
                >
                  <View class="flex-col gap-0.5">
                    {props.servers().length > 0 && (
                      <Button
                        onPress={() => {
                          menuOpen.set(false);
                          props.onRefreshAll();
                        }}
                        class="h-8 flex-row items-center gap-2 rounded-lg px-2.5"
                        style={colorTransitionStyle(MOTION_DURATION.fast)}
                        hoverStyle={rowHoverStyle(dark())}
                        activeStyle={rowActiveStyle(dark())}
                      >
                        <Icon name="refresh" size={14} color={palette().iconSecondary} />
                        <Text class="text-[13px]" style={{ color: palette().textPrimary }}>
                          刷新全部服务
                        </Text>
                      </Button>
                    )}
                    <Button
                      onPress={() => {
                        menuOpen.set(false);
                        props.onOpenAdd('import');
                      }}
                      class="h-8 flex-row items-center gap-2 rounded-lg px-2.5"
                      style={colorTransitionStyle(MOTION_DURATION.fast)}
                      hoverStyle={rowHoverStyle(dark())}
                      activeStyle={rowActiveStyle(dark())}
                    >
                      <Icon name="download" size={14} color={palette().iconSecondary} />
                      <Text class="text-[13px]" style={{ color: palette().textPrimary }}>
                        导入配置 / 备份…
                      </Text>
                    </Button>
                  </View>
                </Popover>
              );
            })()}
          </View>
        </TitleBar>

        <Collapsible
          open={props.searchOpen()}
          reveal
          revealSpring={MOTION_SPRING.disclosure}
          content={
            <View class="px-3 pb-2.5 pt-0.5">
              <View
                class="h-[34px] flex-row items-center gap-2 rounded-full px-3"
                style={[
                  pureGlassStyle({ fallbackBlur: 22 }),
                  { borderWidth: 1, borderColor: 'transparent' },
                  colorTransitionStyle(MOTION_DURATION.fast),
                ]}
                focusWithinStyle={inputFocusStyle(dark())}
              >
                <Icon name="search" size={14} color={palette().iconSecondary} />
                {props.searchOpen() ? (
                  <Input
                    autoFocus
                    autoCorrect={false}
                    autoCapitalize="none"
                    value={props.searchQuery()}
                    onChange={(e) => props.onChangeSearch(e.value)}
                    onKeyPress={(e) => {
                      if (e.key === 'Escape') props.onCloseSearch();
                    }}
                    placeholder="搜索服务名或命令…"
                    class="min-w-0 flex-1 text-[13px] text-foreground"
                  />
                ) : (
                  <View class="h-5 flex-1" />
                )}
                <Button
                  accessibilityLabel="关闭搜索"
                  onPress={props.onCloseSearch}
                  class="h-5 w-5 items-center justify-center rounded-full"
                  style={pressTransitionStyle()}
                  hoverStyle={rowHoverStyle(dark())}
                  activeStyle={pressActiveStyle(0.9)}
                >
                  <Icon name="x" size={12.5} color={palette().iconSecondary} />
                </Button>
              </View>
            </View>
          }
        />
      </View>
    </View>
  );
}
