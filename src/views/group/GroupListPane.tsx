import type { McpGroup } from 'core';
import { Clipboard, colorScheme, platform, Scroll, Text, View } from 'nsh';
import {
  Button,
  Collapsible,
  ContextMenu,
  Input,
  MenuItem,
  MenuSeparator,
  TitleBar,
} from 'nsh/base';

import {
  colorTransitionStyle,
  contextMenuMotionProps,
  glassHoverStyle,
  inputFocusStyle,
  MOTION_DURATION,
  MOTION_SPRING,
  pressActiveStyle,
  pressTransitionStyle,
  rowHoverStyle,
} from '../../motion';
import {
  buildGatewayClientConfigJson,
  buildGatewayEndpointUrl,
  formatShortcut,
} from '../../state/types';
import { pureGlassStyle, semanticPalette } from '../../theme';
import { AnimatedCount } from '../../ui/AnimatedCount';
import { glassTooltip } from '../../ui/GlassTooltip';
import { Icon } from '../../ui/Icon';

export interface GroupListPaneProps {
  groups: () => McpGroup[];
  filteredGroups: () => McpGroup[];
  selectedGroupId: () => string | null;
  creating: () => boolean;
  searchOpen: () => boolean;
  searchQuery: () => string;
  sidebarVisible: () => boolean;
  wide?: () => boolean;
  gatewayPort: () => number;
  authEnabled: () => boolean;
  authToken: () => string;
  onSelectGroup: (id: string) => void;
  onStartCreate: () => void;
  onDeleteGroup: (id: string) => void;
  onToggleSearch: () => void;
  onChangeSearch: (query: string) => void;
  onCloseSearch: () => void;
  onToggleSidebar: () => void;
  onNotify: (message: string) => void;
}

export function GroupListPane(props: GroupListPaneProps) {
  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());
  const isWide = () => props.wide?.() ?? false;
  const zeroBg = () => (dark() ? 'rgba(255, 255, 255, 0)' : 'rgba(0, 0, 0, 0)');

  const handleCopyEndpoint = (group: McpGroup) => {
    const url = buildGatewayEndpointUrl(props.gatewayPort(), group.name);
    void Clipboard.writeText(url);
    props.onNotify(`已复制分组端点 ${url}`);
  };

  const handleCopyClientJson = (group: McpGroup) => {
    const json = buildGatewayClientConfigJson({
      port: props.gatewayPort(),
      groupName: group.name,
      authEnabled: props.authEnabled(),
      authToken: props.authToken(),
    });
    void Clipboard.writeText(json);
    props.onNotify(
      props.authEnabled()
        ? `已复制分组 ${group.name} 的接入 JSON（含鉴权头）`
        : `已复制分组 ${group.name} 的接入 JSON`,
    );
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
        {props.groups().length === 0 && !props.creating() ? (
          <View class="mx-auto max-w-[440px] flex-1 items-center justify-center px-6 py-16">
            <Icon name="folder" size={30} color={palette().textTertiary} />
            <Text class="mt-3.5 text-[16px] font-semibold" style={{ color: palette().textPrimary }}>
              暂无服务分组
            </Text>
            <Text
              class="mt-2 text-center text-[13px] leading-5"
              style={{ color: palette().textSecondary }}
            >
              按工作场景组合不同的 MCP 服务与能力，生成独立的 /mcp/分组名 聚合端点，避免单个 AI
              客户端加载过多工具。
            </Text>
            <Button
              onPress={props.onStartCreate}
              class="mt-5 h-[34px] flex-row items-center gap-1.5 rounded-full px-4"
              style={[{ backgroundColor: palette().brand }, pressTransitionStyle()]}
              hoverStyle={{ opacity: 0.92 }}
              activeStyle={pressActiveStyle(0.96)}
            >
              <Icon name="plus" size={14.5} color="#ffffff" />
              <Text class="text-[13px] font-semibold text-white">新建分组</Text>
            </Button>
          </View>
        ) : props.filteredGroups().length === 0 && !props.creating() ? (
          <View class="flex-1 items-center justify-center px-6 py-16">
            <Icon name="search" size={22} color={palette().textTertiary} />
            <Text class="mt-2.5 text-[13.5px] font-medium" style={{ color: palette().textPrimary }}>
              没有匹配的分组
            </Text>
            <Button
              onPress={props.onCloseSearch}
              class="mt-3 h-7 rounded-full px-3"
              style={[pureGlassStyle(), pressTransitionStyle()]}
              hoverStyle={glassHoverStyle(dark())}
              activeStyle={pressActiveStyle(0.96)}
            >
              <Text class="text-[12px]" style={{ color: palette().textPrimary }}>
                清除搜索
              </Text>
            </Button>
          </View>
        ) : (
          <View class={isWide() ? 'mx-auto w-full max-w-[700px] flex-col' : 'flex-col'}>
            <Collapsible
              open={props.creating()}
              reveal
              revealSpring={MOTION_SPRING.disclosure}
              content={
                <View
                  class="mb-1 flex-col gap-1 rounded-[11px] px-3.5 py-2.5"
                  style={{ backgroundColor: palette().noteSelectedBg }}
                >
                  <View class="flex-row items-center gap-2">
                    <Icon name="folder" size={14} color={palette().brand} />
                    <Text
                      class="text-[14px] font-semibold"
                      style={{ color: palette().textPrimary }}
                    >
                      未命名新分组
                    </Text>
                  </View>
                  <Text class="pl-[22px] text-[12px]" style={{ color: palette().textSecondary }}>
                    正在右侧编辑…
                  </Text>
                </View>
              }
            />

            {props.filteredGroups().map((group, idx) => {
              const list = props.filteredGroups();
              const isSelected = () => !props.creating() && props.selectedGroupId() === group.id;
              const nextIsSelected = () =>
                !props.creating() &&
                idx < list.length - 1 &&
                props.selectedGroupId() === list[idx + 1].id;
              const showDivider = () => idx < list.length - 1 && !isSelected() && !nextIsSelected();
              const ctxMotion = () => contextMenuMotionProps();
              const encodedPath = `/mcp/${encodeURIComponent(group.name)}`;

              return (
                <View class="flex-col">
                  <ContextMenu
                    popupClass="min-w-[180px] rounded-[12px] p-1"
                    popupStyle={[pureGlassStyle({ fallbackBlur: 24 }), ctxMotion().baseTransition]}
                    popupStartingStyle={ctxMotion().popupStartingStyle}
                    popupEndingStyle={ctxMotion().popupEndingStyle}
                    trigger={
                      <View
                        role="button"
                        onPress={() => props.onSelectGroup(group.id)}
                        class={
                          isWide()
                            ? 'flex-row items-center justify-between gap-3 rounded-[12px] px-4 py-3'
                            : 'flex-col gap-1 rounded-[11px] px-3.5 py-2.5'
                        }
                        style={[
                          {
                            backgroundColor: isSelected() ? palette().noteSelectedBg : zeroBg(),
                          },
                          colorTransitionStyle(MOTION_DURATION.fast),
                        ]}
                        hoverStyle={isSelected() ? undefined : rowHoverStyle(dark())}
                      >
                        <View class="min-w-0 flex-1 flex-col gap-1">
                          <View class="flex-row items-center justify-between gap-2">
                            <View class="min-w-0 flex-1 flex-row items-center gap-2">
                              <Icon name="folder" size={14} color={palette().brand} />
                              <Text
                                class="min-w-0 shrink text-[14px] font-semibold"
                                style={{ color: palette().textPrimary, numberOfLines: 1 }}
                              >
                                {group.name}
                              </Text>
                            </View>
                            {!isWide() && (
                              <Text
                                class="shrink-0 text-[11.5px]"
                                style={{
                                  color: palette().textTertiary,
                                  fontFamily: 'SF Mono, Menlo, monospace',
                                }}
                              >
                                {group.config.servers.length} 服务
                              </Text>
                            )}
                          </View>

                          <Text
                            class="pl-[22px] text-[12px]"
                            style={{
                              color: palette().textTertiary,
                              fontFamily: 'SF Mono, Menlo, monospace',
                              numberOfLines: 1,
                            }}
                          >
                            {encodedPath}
                          </Text>
                        </View>

                        {isWide() && (
                          <View class="shrink-0 flex-row items-center gap-2.5">
                            <Text
                              class="text-[12px]"
                              style={{
                                color: palette().textTertiary,
                                fontFamily: 'SF Mono, Menlo, monospace',
                              }}
                            >
                              {group.config.servers.length} 服务
                            </Text>
                            <Icon name="chevron-right" size={14} color={palette().textTertiary} />
                          </View>
                        )}
                      </View>
                    }
                  >
                    <View class="flex-col gap-0.5">
                      <MenuItem
                        onSelect={() => handleCopyClientJson(group)}
                        class="flex-row items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-secondary"
                      >
                        <Icon name="copy" size={13.5} color={palette().iconSecondary} />
                        <Text class="text-[13px]" style={{ color: palette().textPrimary }}>
                          复制接入 JSON
                        </Text>
                      </MenuItem>
                      <MenuItem
                        onSelect={() => handleCopyEndpoint(group)}
                        class="flex-row items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-secondary"
                      >
                        <Icon name="globe" size={13.5} color={palette().iconSecondary} />
                        <Text class="text-[13px]" style={{ color: palette().textPrimary }}>
                          复制端点 URL
                        </Text>
                      </MenuItem>
                      <MenuSeparator
                        class="my-1 h-[1px]"
                        style={{ backgroundColor: palette().hairline }}
                      />
                      <MenuItem
                        destructive
                        onSelect={() => props.onDeleteGroup(group.id)}
                        class="flex-row items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-destructive/10"
                      >
                        <Icon name="trash" size={13.5} color={palette().statusErrorDot} />
                        <Text class="text-[13px]" style={{ color: palette().statusErrorText }}>
                          删除分组…
                        </Text>
                      </MenuItem>
                    </View>
                  </ContextMenu>

                  {idx < list.length - 1 && (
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
        )}
      </Scroll>

      {/* 上层顶栏：与服务列表保持完全一致的「搜索 + 新建 +」布局 */}
      <View class="absolute top-0 left-0 right-0 flex-col" style={{ pointerEvents: 'box-none' }}>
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
                服务分组
              </Text>
              <AnimatedCount
                value={props.filteredGroups().length}
                suffix=" 个分组"
                class="text-[12px] leading-[16px]"
                color={palette().textTertiary}
              />
            </View>
          </View>

          <View class="shrink-0 flex-row items-center gap-1.5">
            {props.groups().length > 0 && (
              <Button
                accessibilityLabel="搜索分组"
                tooltip={glassTooltip(formatShortcut('搜索分组 (⌘F)'), 'bottom')}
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
              accessibilityLabel="新建分组"
              tooltip={glassTooltip('新建服务分组', 'bottom')}
              onPress={props.onStartCreate}
              class="h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full"
              style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
              hoverStyle={glassHoverStyle(dark())}
              activeStyle={pressActiveStyle(0.92)}
            >
              <Icon name="plus" size={18.5} color={palette().iconPrimary} />
            </Button>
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
                    placeholder="搜索分组名称…"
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
