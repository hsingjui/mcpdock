import type { GatewayStatus } from 'core';
import { Clipboard, colorScheme, Scroll, signal, Text, View } from 'nsh';
import { Button, Popover, TitleBar } from 'nsh/base';

import {
  colorTransitionStyle,
  glassHoverStyle,
  MOTION_DURATION,
  popoverMotionProps,
  pressActiveStyle,
  pressTransitionStyle,
  rowActiveStyle,
  rowHoverStyle,
  subtleHoverStyle,
} from '../../motion';
import {
  buildGatewayClientConfigJson,
  buildGatewayEndpointUrl,
  formatShortcut,
  type ServerStatus,
} from '../../state/types';
import { MAC_BACKDROP, pureGlassStyle, semanticPalette } from '../../theme';
import { AnimatedCount } from '../../ui/AnimatedCount';
import { CopyIcon } from '../../ui/CopyIcon';
import { glassTooltip } from '../../ui/GlassTooltip';
import { Icon, type IconName } from '../../ui/Icon';
import { SpinningIcon } from '../../ui/SpinningIcon';
import { StatusDot } from '../../ui/StatusDot';
import { createCopyState } from '../../ui/useCopyState';

export type NavSection = 'mcp' | 'group' | 'settings';
export type SmartFilter = 'all' | 'running' | 'error' | 'disabled' | 'stdio' | 'http';

export interface SidebarCounts {
  all: number;
  running: number;
  error: number;
  disabled: number;
  stdio: number;
  http: number;
  groups: number;
}

export interface SidebarProps {
  activeSection: () => NavSection;
  activeFilter: () => SmartFilter;
  counts: () => SidebarCounts;
  onSelectFilter: (filter: SmartFilter) => void;
  onSelectSection: (section: NavSection) => void;
  onOpenImport: () => void;
  onToggleSidebar: () => void;
  gateway: () => GatewayStatus;
  fallbackPort: () => number;
  authEnabled: () => boolean;
  authToken: () => string;
  syncError: () => string | null;
  onResyncRuntime: () => void | Promise<void>;
  onRestartGateway: () => Promise<void>;
  onAutoFixGatewayPort: () => Promise<void>;
  onNotify: (message: string) => void;
}

export function Sidebar(props: SidebarProps) {
  const gatewayOpen = signal(false);
  const restarting = signal(false);
  const fixingPort = signal(false);
  const copyState = createCopyState(1400);

  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());

  const activePort = () => props.gateway().port ?? props.fallbackPort();
  const endpointUrl = () => buildGatewayEndpointUrl(activePort());

  const gatewayDotStatus = (): ServerStatus => {
    if (restarting() || fixingPort()) return 'connecting';
    if (props.gateway().error) return 'error';
    if (props.syncError()) return 'connecting';
    if (props.gateway().running) return 'running';
    return 'connecting';
  };

  const handleCopyEndpoint = () => {
    void Clipboard.writeText(endpointUrl());
    copyState.markCopied('endpoint');
    props.onNotify(`已复制网关端点 ${endpointUrl()}`);
  };

  const handleCopyClientConfig = () => {
    const json = buildGatewayClientConfigJson({
      port: activePort(),
      authEnabled: props.authEnabled(),
      authToken: props.authToken(),
    });
    void Clipboard.writeText(json);
    copyState.markCopied('clientJson');
    props.onNotify(
      props.authEnabled()
        ? '已复制全局接入 JSON（已自动包含 Bearer 鉴权头）'
        : '已复制全局客户端接入 JSON',
    );
  };

  const handleRestart = async () => {
    if (restarting()) return;
    restarting.set(true);
    try {
      await props.onRestartGateway();
    } finally {
      restarting.set(false);
    }
  };

  const handleAutoFixPort = async () => {
    if (fixingPort()) return;
    fixingPort.set(true);
    try {
      await props.onAutoFixGatewayPort();
    } finally {
      fixingPort.set(false);
    }
  };

  const renderFilterItem = (item: {
    key: SmartFilter;
    label: string;
    icon: IconName;
    iconColor?: () => string;
    count: () => number;
    alert?: boolean;
  }) => {
    const selected = () => props.activeSection() === 'mcp' && props.activeFilter() === item.key;
    const zeroBg = () => (dark() ? 'rgba(255, 255, 255, 0)' : 'rgba(0, 0, 0, 0)');

    return (
      <Button
        selected={selected()}
        onPress={() => {
          props.onSelectFilter(item.key);
        }}
        class="h-[34px] flex-row items-center justify-between rounded-[10px] px-2.5"
        style={[
          {
            backgroundColor: selected() ? palette().sidebarSelectedBg : zeroBg(),
          },
          colorTransitionStyle(MOTION_DURATION.fast),
        ]}
        hoverStyle={
          selected() ? { backgroundColor: palette().sidebarSelectedBg } : rowHoverStyle(dark())
        }
        activeStyle={{ opacity: 0.78 }}
      >
        <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
          <Icon
            name={item.icon}
            size={16}
            color={item.iconColor ? item.iconColor() : palette().brand}
          />
          <Text
            class="min-w-0 shrink text-[13.5px]"
            style={{
              color: palette().textPrimary,
              fontWeight: selected() ? '600' : '500',
              numberOfLines: 1,
            }}
          >
            {item.label}
          </Text>
        </View>

        {item.alert && item.count() > 0 ? (
          <View
            class="h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5"
            style={[
              { backgroundColor: palette().statusErrorBg },
              colorTransitionStyle(MOTION_DURATION.standard),
            ]}
          >
            <AnimatedCount
              value={item.count()}
              class="text-[11.5px] font-semibold"
              color={palette().statusErrorText}
            />
          </View>
        ) : (
          <AnimatedCount value={item.count()} class="text-[13px]" color={palette().textTertiary} />
        )}
      </Button>
    );
  };

  // 此刻没用的不出现：只展示有服务或当前选中的状态/协议筛选
  const visibleStatusFilters = () => {
    const c = props.counts();
    const cur = props.activeSection() === 'mcp' ? props.activeFilter() : null;
    const list: Array<{
      key: SmartFilter;
      label: string;
      icon: IconName;
      iconColor: () => string;
      count: () => number;
      alert?: boolean;
    }> = [];
    if (c.running > 0 || cur === 'running') {
      list.push({
        key: 'running',
        label: '运行中',
        icon: 'check',
        iconColor: () => palette().statusRunningDot,
        count: () => props.counts().running,
      });
    }
    if (c.error > 0 || cur === 'error') {
      list.push({
        key: 'error',
        label: '连接异常',
        icon: 'alert',
        iconColor: () => palette().statusErrorDot,
        count: () => props.counts().error,
        alert: true,
      });
    }
    if (c.disabled > 0 || cur === 'disabled') {
      list.push({
        key: 'disabled',
        label: '已停用',
        icon: 'stop',
        iconColor: () => palette().statusMutedDot,
        count: () => props.counts().disabled,
      });
    }
    return list;
  };

  const visibleTransportFilters = () => {
    const c = props.counts();
    const cur = props.activeSection() === 'mcp' ? props.activeFilter() : null;
    // 只有当同时存在多种协议，或已选中某个协议筛选时才展示协议分组，避免单协议下的冗余
    const hasBoth = c.stdio > 0 && c.http > 0;
    const list: Array<{
      key: SmartFilter;
      label: string;
      icon: IconName;
      count: () => number;
    }> = [];
    if ((hasBoth && c.stdio > 0) || cur === 'stdio') {
      list.push({
        key: 'stdio',
        label: '本地 STDIO',
        icon: 'terminal',
        count: () => props.counts().stdio,
      });
    }
    if ((hasBoth && c.http > 0) || cur === 'http') {
      list.push({
        key: 'http',
        label: '远程 HTTP',
        icon: 'globe',
        count: () => props.counts().http,
      });
    }
    return list;
  };

  return (
    /* 备忘录同款：贴齐左边缘的整高透底 NSVisualEffectView 侧边栏 */
    <View class="flex-1 flex-col justify-between" macos={{ backdrop: MAC_BACKDROP.sidebar }}>
      <View class="flex-1 flex-col">
        {/* 顶栏 56px：左侧自然留给红绿灯，右侧两枚 36×36 Liquid Glass 圆形按钮 */}
        <TitleBar class="h-[56px] flex-row items-center justify-end gap-2 px-3">
          <Button
            accessibilityLabel="导入配置"
            tooltip={glassTooltip(formatShortcut('导入配置 (⌘⇧I)'), 'bottom')}
            onPress={props.onOpenImport}
            class="h-[36px] w-[36px] items-center justify-center rounded-full"
            style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
            hoverStyle={glassHoverStyle(dark())}
            activeStyle={pressActiveStyle(0.92)}
          >
            <Icon name="download" size={19.5} color={palette().iconPrimary} />
          </Button>
          <Button
            accessibilityLabel="收起侧边栏"
            tooltip={glassTooltip(formatShortcut('收起侧边栏 (⌘\\)'), 'bottom')}
            onPress={props.onToggleSidebar}
            class="h-[36px] w-[36px] items-center justify-center rounded-full"
            style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
            hoverStyle={glassHoverStyle(dark())}
            activeStyle={pressActiveStyle(0.92)}
          >
            <Icon name="panel-left" size={20.5} color={palette().iconPrimary} />
          </Button>
        </TitleBar>

        {/* 源列表内容 */}
        <Scroll class="flex-1" contentClass="px-2.5 pb-3 pt-1 gap-4">
          <View class="flex-col gap-0.5">
            {renderFilterItem({
              key: 'all',
              label: '全部服务',
              icon: 'server',
              count: () => props.counts().all,
            })}
          </View>

          {visibleStatusFilters().length > 0 && (
            <View class="flex-col gap-0.5">
              <Text
                class="px-2.5 pb-1 text-[12px] font-semibold"
                style={{ color: palette().textTertiary }}
              >
                状态
              </Text>
              {visibleStatusFilters().map((item) => renderFilterItem(item))}
            </View>
          )}

          {visibleTransportFilters().length > 0 && (
            <View class="flex-col gap-0.5">
              <Text
                class="px-2.5 pb-1 text-[12px] font-semibold"
                style={{ color: palette().textTertiary }}
              >
                传输协议
              </Text>
              {visibleTransportFilters().map((item) => renderFilterItem(item))}
            </View>
          )}

          <View class="flex-col gap-0.5">
            <Text
              class="px-2.5 pb-1 text-[12px] font-semibold"
              style={{ color: palette().textTertiary }}
            >
              管理
            </Text>
            {(
              [
                {
                  key: 'group',
                  label: '服务分组',
                  icon: 'folder',
                  count: () => props.counts().groups,
                },
                { key: 'settings', label: '偏好设置', icon: 'settings', count: null },
              ] as const
            ).map((item) => {
              const selected = () => props.activeSection() === item.key;
              const zeroBg = () => (dark() ? 'rgba(255, 255, 255, 0)' : 'rgba(0, 0, 0, 0)');
              return (
                <Button
                  selected={selected()}
                  onPress={() => props.onSelectSection(item.key)}
                  class="h-[34px] flex-row items-center justify-between rounded-[10px] px-2.5"
                  style={[
                    {
                      backgroundColor: selected() ? palette().sidebarSelectedBg : zeroBg(),
                    },
                    colorTransitionStyle(MOTION_DURATION.fast),
                  ]}
                  hoverStyle={
                    selected()
                      ? { backgroundColor: palette().sidebarSelectedBg }
                      : rowHoverStyle(dark())
                  }
                  activeStyle={{ opacity: 0.78 }}
                >
                  <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
                    <Icon name={item.icon} size={16} color={palette().brand} />
                    <Text
                      class="text-[13.5px]"
                      style={{
                        color: palette().textPrimary,
                        fontWeight: selected() ? '600' : '500',
                      }}
                    >
                      {item.label}
                    </Text>
                  </View>
                  {item.count !== null && (
                    <AnimatedCount
                      value={item.count()}
                      class="text-[13px]"
                      color={palette().textTertiary}
                    />
                  )}
                </Button>
              );
            })}
          </View>
        </Scroll>
      </View>

      {/* 底部极简一行 Gateway 状态栏：左侧触发详情浮层，右侧独立快捷按钮避免误触弹窗 */}
      <View class="px-2 py-2" style={{ borderTopWidth: 1, borderColor: palette().hairline }}>
        <View
          class="flex-row items-center justify-between gap-0.5 rounded-[10px] pr-0.5"
          style={[
            {
              backgroundColor: gatewayOpen() ? palette().sidebarSelectedBg : 'transparent',
            },
            colorTransitionStyle(MOTION_DURATION.fast),
          ]}
        >
          {(() => {
            const popMotion = () => popoverMotionProps('top');
            return (
              <Popover
                open={gatewayOpen()}
                onOpenChange={(e) => gatewayOpen.set(e.open)}
                placement="top"
                align="start"
                offset={10}
                popupClass="w-[292px] rounded-[16px] p-3.5"
                popupStyle={[pureGlassStyle({ fallbackBlur: 28 }), popMotion().baseTransition]}
                popupStartingStyle={popMotion().popupStartingStyle}
                popupEndingStyle={popMotion().popupEndingStyle}
                trigger={
                  <View
                    role="button"
                    accessibilityLabel="查看本地网关状态"
                    class="min-w-0 flex-1 flex-row items-center gap-2 rounded-[10px] px-1.5 py-1"
                    style={colorTransitionStyle(MOTION_DURATION.fast)}
                    hoverStyle={gatewayOpen() ? undefined : rowHoverStyle(dark())}
                    activeStyle={rowActiveStyle(dark())}
                  >
                    <StatusDot status={gatewayDotStatus()} size={7.5} />
                    <View class="min-w-0 flex-1 flex-col">
                      <Text
                        class="text-[12px] font-medium"
                        style={{
                          color: props.gateway().error
                            ? palette().statusErrorText
                            : props.syncError()
                              ? palette().statusConnectingText
                              : palette().textPrimary,
                          fontFamily: 'SF Mono, Menlo, monospace',
                          fontVariant: ['tabular-nums'],
                          numberOfLines: 1,
                        }}
                      >
                        {props.gateway().running
                          ? `localhost:${activePort()}`
                          : props.gateway().error
                            ? '网关异常'
                            : '网关启动中…'}
                      </Text>
                      <Text
                        class="text-[11px]"
                        style={{
                          color: props.syncError()
                            ? palette().statusConnectingText
                            : palette().textTertiary,
                          fontVariant: ['tabular-nums'],
                          numberOfLines: 1,
                        }}
                      >
                        {props.gateway().error
                          ? `端口 ${activePort()} 启动失败`
                          : props.syncError()
                            ? '状态同步中断 · 点击重试'
                            : props.gateway().running
                              ? props.counts().all === 0
                                ? '已就绪 · 暂无服务'
                                : `已就绪 · ${props.counts().running} 个服务在线`
                              : '正在初始化本地端口'}
                      </Text>
                    </View>
                  </View>
                }
              >
                <View class="flex-col gap-3">
                  <View class="flex-row items-center justify-between">
                    <View class="flex-row items-center gap-1.5">
                      <StatusDot status={gatewayDotStatus()} size={8} />
                      <Text
                        class="text-[13px] font-semibold"
                        style={{ color: palette().textPrimary }}
                      >
                        {props.gateway().running
                          ? 'MCP 本地网关'
                          : props.gateway().error
                            ? '网关启动失败'
                            : '网关初始化中'}
                      </Text>
                    </View>
                    <Text class="text-[11.5px]" style={{ color: palette().textTertiary }}>
                      {props.authEnabled() ? '已启用鉴权' : '无鉴权'}
                    </Text>
                  </View>

                  {props.syncError() && (
                    <View
                      class="flex-col gap-2 rounded-lg p-2.5"
                      style={{ backgroundColor: palette().statusConnectingBg }}
                    >
                      <Text
                        class="text-[11.5px] leading-4"
                        style={{ color: palette().statusConnectingText }}
                      >
                        {props.syncError()}
                      </Text>
                      <Button
                        onPress={() => void props.onResyncRuntime()}
                        class="self-start rounded-md px-2 py-1"
                        style={[
                          { backgroundColor: palette().groupedSurface },
                          pressTransitionStyle(),
                        ]}
                        hoverStyle={subtleHoverStyle(dark())}
                        activeStyle={pressActiveStyle(0.96)}
                      >
                        <Text
                          class="text-[11.5px] font-medium"
                          style={{ color: palette().textPrimary }}
                        >
                          重新同步状态
                        </Text>
                      </Button>
                    </View>
                  )}

                  {props.gateway().error ? (
                    <View
                      class="flex-col gap-2 rounded-lg p-2.5"
                      style={{ backgroundColor: palette().statusErrorBg }}
                    >
                      <Text
                        class="text-[11.5px] leading-4"
                        style={{ color: palette().statusErrorText }}
                      >
                        {props.gateway().error}
                      </Text>
                      <Button
                        disabled={fixingPort()}
                        onPress={() => void handleAutoFixPort()}
                        class="h-7 self-start flex-row items-center gap-1.5 rounded-lg px-2.5 disabled:opacity-45"
                        style={[{ backgroundColor: palette().brand }, pressTransitionStyle()]}
                        hoverStyle={{ opacity: 0.92 }}
                        activeStyle={pressActiveStyle(0.96)}
                      >
                        <Text class="text-[11.5px] font-semibold text-white">
                          {fixingPort() ? '正在切换端口…' : '自动换用空闲端口'}
                        </Text>
                      </Button>
                    </View>
                  ) : (
                    <View class="flex-col gap-2">
                      <View
                        class="flex-row items-center justify-between rounded-lg px-2.5 py-2"
                        style={{ backgroundColor: palette().groupedSurface }}
                      >
                        <Text
                          class="min-w-0 flex-1 text-[11.5px]"
                          style={{
                            color: palette().textPrimary,
                            fontFamily: 'SF Mono, Menlo, monospace',
                            numberOfLines: 1,
                          }}
                        >
                          {endpointUrl()}
                        </Text>
                        <Button
                          accessibilityLabel="复制端点 URL"
                          tooltip={glassTooltip('复制端点 URL', 'top')}
                          onPress={handleCopyEndpoint}
                          class="ml-2 h-6 w-6 items-center justify-center rounded-md"
                          style={pressTransitionStyle()}
                          hoverStyle={rowHoverStyle(dark())}
                          activeStyle={pressActiveStyle(0.9)}
                        >
                          <CopyIcon
                            copied={copyState.isCopied('endpoint')}
                            size={13}
                            color={palette().iconSecondary}
                          />
                        </Button>
                      </View>

                      <Button
                        onPress={handleCopyClientConfig}
                        class="h-8 flex-row items-center justify-center gap-1.5 rounded-lg"
                        style={[{ backgroundColor: palette().brandSoft }, pressTransitionStyle()]}
                        hoverStyle={{ opacity: 0.9 }}
                        activeStyle={pressActiveStyle(0.96)}
                      >
                        <CopyIcon
                          copied={copyState.isCopied('clientJson')}
                          size={12.5}
                          color={palette().brandText}
                        />
                        <Text
                          class="text-[12px] font-semibold"
                          style={{ color: palette().brandText }}
                        >
                          {copyState.isCopied('clientJson')
                            ? '已复制客户端接入 JSON'
                            : '复制客户端接入 JSON'}
                        </Text>
                      </Button>
                    </View>
                  )}

                  <View
                    class="flex-row items-center justify-between gap-2 pt-2"
                    style={{ borderTopWidth: 1, borderColor: palette().hairline }}
                  >
                    <Button
                      onPress={() => {
                        gatewayOpen.set(false);
                        props.onSelectSection('settings');
                      }}
                      class="h-7 flex-1 items-center justify-center rounded-lg"
                      style={[
                        { backgroundColor: palette().groupedSurface },
                        pressTransitionStyle(),
                      ]}
                      hoverStyle={subtleHoverStyle(dark())}
                      activeStyle={pressActiveStyle(0.96)}
                    >
                      <Text
                        class="text-[11.5px] font-medium"
                        style={{ color: palette().textSecondary }}
                      >
                        端口与鉴权设置
                      </Text>
                    </Button>
                    <Button
                      disabled={restarting()}
                      onPress={() => void handleRestart()}
                      class="h-7 flex-1 flex-row items-center justify-center gap-1.5 rounded-lg disabled:opacity-45"
                      style={[
                        { backgroundColor: palette().groupedSurface },
                        pressTransitionStyle(),
                      ]}
                      hoverStyle={subtleHoverStyle(dark())}
                      activeStyle={pressActiveStyle(0.96)}
                    >
                      <SpinningIcon
                        name="refresh"
                        spinning={restarting()}
                        size={11.5}
                        color={restarting() ? palette().brand : palette().textSecondary}
                      />
                      <Text
                        class="text-[11.5px] font-medium"
                        style={{ color: palette().textSecondary }}
                      >
                        {restarting() ? '重启中…' : '重启网关'}
                      </Text>
                    </Button>
                  </View>
                </View>
              </Popover>
            );
          })()}

          <View class="shrink-0 flex-row items-center">
            <Button
              accessibilityLabel="复制全局接入配置"
              tooltip={glassTooltip('复制客户端接入 JSON', 'top')}
              onPress={handleCopyClientConfig}
              class="h-6 w-6 items-center justify-center rounded-md"
              style={pressTransitionStyle()}
              hoverStyle={rowHoverStyle(dark())}
              activeStyle={pressActiveStyle(0.9)}
            >
              <CopyIcon
                copied={copyState.isCopied('clientJson')}
                size={13.5}
                color={palette().iconSecondary}
              />
            </Button>
            <Button
              accessibilityLabel="重启网关"
              tooltip={glassTooltip('重启本地网关', 'top')}
              disabled={restarting()}
              onPress={() => void handleRestart()}
              class="h-6 w-6 items-center justify-center rounded-md disabled:opacity-50"
              style={pressTransitionStyle()}
              hoverStyle={rowHoverStyle(dark())}
              activeStyle={pressActiveStyle(0.9)}
            >
              <SpinningIcon
                name="refresh"
                spinning={restarting()}
                size={13.5}
                color={restarting() ? palette().brand : palette().iconSecondary}
              />
            </Button>
          </View>
        </View>
      </View>
    </View>
  );
}
