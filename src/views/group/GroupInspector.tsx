import type { McpCapability, McpGroup, McpGroupInput, McpGroupServerSelection } from 'core';
import { Clipboard, colorScheme, createMotion, effect, Scroll, signal, Text, View } from 'nsh';
import { Button, Checkbox, Collapsible, Input, Popover, TitleBar } from 'nsh/base';

import {
  colorTransitionStyle,
  glassHoverStyle,
  inputFocusStyle,
  MOTION_DURATION,
  MOTION_SPRING,
  playErrorShake,
  popoverMotionProps,
  pressActiveStyle,
  pressTransitionStyle,
  rowHoverStyle,
  subtleHoverStyle,
} from '../../motion';
import {
  buildGatewayClientConfigJson,
  buildGatewayEndpointUrl,
  formatError,
  type ServerView,
} from '../../state/types';
import { pureGlassStyle, semanticPalette } from '../../theme';
import { AnimatedChevron } from '../../ui/AnimatedChevron';
import { AppSwitch } from '../../ui/AppSwitch';
import { CopyIcon } from '../../ui/CopyIcon';
import { glassTooltip } from '../../ui/GlassTooltip';
import { Icon } from '../../ui/Icon';
import { StageReveal } from '../../ui/StageReveal';
import { StatusDot, statusLabel } from '../../ui/StatusDot';
import { createCopyState } from '../../ui/useCopyState';

type CapabilityCategory = 'tools' | 'prompts' | 'resources';

export interface GroupInspectorProps {
  group: () => McpGroup | null;
  creating: () => boolean;
  servers: () => ServerView[];
  capabilities: () => Record<number, McpCapability[]>;
  gatewayPort: () => number;
  authEnabled: () => boolean;
  authToken: () => string;
  onDirtyChange?: (dirty: boolean) => void;
  onStartCreate: () => void;
  onCancelCreate: () => void;
  onClose: () => void;
  onSaveGroup: (input: McpGroupInput, editingId: string | null) => Promise<void>;
  onDeleteGroup: (id: string) => Promise<void>;
  onNotify: (message: string) => void;
}

function cloneSelection(sel: McpGroupServerSelection): McpGroupServerSelection {
  return {
    serverId: sel.serverId,
    name: sel.name,
    tools: sel.tools ? [...sel.tools] : null,
    prompts: sel.prompts ? [...sel.prompts] : null,
    resources: sel.resources ? [...sel.resources] : null,
  };
}

function categoryType(cat: CapabilityCategory): 'tool' | 'prompt' | 'resource' {
  if (cat === 'tools') return 'tool';
  if (cat === 'prompts') return 'prompt';
  return 'resource';
}

function categoryLabel(cat: CapabilityCategory): string {
  if (cat === 'tools') return '工具';
  if (cat === 'prompts') return '提示词';
  return '资源';
}

export function GroupInspector(props: GroupInspectorProps) {
  const draftName = signal('');
  const draftSelections = signal<McpGroupServerSelection[]>([]);
  const expandedServers = signal<Record<number, boolean>>({});
  const moreMenuOpen = signal(false);
  const saving = signal(false);
  const dirty = signal(false);
  const errorText = signal<string | null>(null);
  const copyState = createCopyState(1400);

  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());

  const setDirty = (val: boolean) => {
    dirty.set(val);
    props.onDirtyChange?.(val);
  };

  // 当切换选中的分组、外部更新当前分组或进入新建模式时，同步表单草稿
  let lastKey = '';
  effect(() => {
    const isCreating = props.creating();
    const grp = props.group();
    const key = isCreating
      ? '__creating__'
      : grp
        ? `${grp.id}:${grp.name}:${grp.updatedAt}:${JSON.stringify(grp.config)}`
        : '__empty__';
    if (key === lastKey) return;
    lastKey = key;

    errorText.set(null);
    setDirty(false);
    if (isCreating) {
      draftName.set('');
      draftSelections.set([]);
      expandedServers.set({});
    } else if (grp) {
      draftName.set(grp.name);
      draftSelections.set(grp.config.servers.map(cloneSelection));
      expandedServers.set({});
    }
  });

  const capsOf = (serverId: number, cat: CapabilityCategory): McpCapability[] => {
    const list = props.capabilities()[serverId] ?? [];
    const targetType = categoryType(cat);
    return list.filter((c) => c.type === targetType);
  };

  const selectionFor = (serverId: number): McpGroupServerSelection | undefined =>
    draftSelections().find((s) => s.serverId === serverId);

  const hasServer = (serverId: number): boolean => Boolean(selectionFor(serverId));

  const toggleServer = (server: ServerView, checked: boolean) => {
    setDirty(true);
    if (checked) {
      draftSelections.update((list) => {
        if (list.some((item) => item.serverId === server.id)) return list;
        return [
          ...list,
          {
            serverId: server.id,
            name: server.name,
            tools: null,
            prompts: null,
            resources: null,
          },
        ];
      });
    } else {
      draftSelections.update((list) => list.filter((item) => item.serverId !== server.id));
      // 移出分组时自动收起能力筛选，不留下幽灵面板
      expandedServers.update((prev) => ({ ...prev, [server.id]: false }));
    }
  };

  const updateServerSelection = (
    server: ServerView,
    updater: (sel: McpGroupServerSelection) => McpGroupServerSelection,
  ) => {
    setDirty(true);
    draftSelections.update((list) => list.map((s) => (s.serverId === server.id ? updater(s) : s)));
  };

  const isCapabilitySelected = (
    serverId: number,
    cat: CapabilityCategory,
    key: string,
  ): boolean => {
    const sel = selectionFor(serverId);
    if (!sel) return false;
    const val = sel[cat];
    if (val === null || val === undefined) return true;
    return val.includes(key);
  };

  const toggleCapability = (
    server: ServerView,
    cat: CapabilityCategory,
    key: string,
    checked: boolean,
  ) => {
    const allKeys = capsOf(server.id, cat).map((c) => c.capabilityKey);
    updateServerSelection(server, (sel) => {
      const current = sel[cat];
      let nextList: string[];
      if (current === null || current === undefined) {
        // 从「全部 (null)」取消单个选项时，保留其余全部已知能力
        nextList = checked ? [...allKeys] : allKeys.filter((k) => k !== key);
      } else if (checked) {
        nextList = current.includes(key) ? [...current] : [...current, key];
      } else {
        nextList = current.filter((k) => k !== key);
      }
      return { ...sel, [cat]: nextList };
    });
  };

  const setCategoryAll = (server: ServerView, cat: CapabilityCategory) => {
    updateServerSelection(server, (sel) => ({ ...sel, [cat]: null }));
  };

  const setCategoryCustom = (server: ServerView, cat: CapabilityCategory) => {
    const allKeys = capsOf(server.id, cat).map((c) => c.capabilityKey);
    updateServerSelection(server, (sel) => {
      if (Array.isArray(sel[cat])) return sel;
      return { ...sel, [cat]: allKeys };
    });
  };

  const setCategoryNone = (server: ServerView, cat: CapabilityCategory) => {
    updateServerSelection(server, (sel) => ({ ...sel, [cat]: [] }));
  };

  const categorySummary = (serverId: number, cat: CapabilityCategory): string => {
    const sel = selectionFor(serverId);
    const total = capsOf(serverId, cat).length;
    if (!sel) return `0/${total}`;
    const val = sel[cat];
    if (val === null || val === undefined) return total > 0 ? `全部 (${total})` : '全部';
    if (val.length === 0) return '不暴露';
    return `${val.length}/${total}`;
  };

  const endpointUrl = () => {
    const n = draftName().trim() || props.group()?.name || 'my-group';
    return buildGatewayEndpointUrl(props.gatewayPort(), n);
  };

  const endpointPendingSave = () => {
    if (props.creating()) return true;
    const savedName = props.group()?.name ?? '';
    return draftName().trim() !== savedName;
  };

  const handleCopyEndpoint = () => {
    const url = endpointUrl();
    void Clipboard.writeText(url);
    copyState.markCopied('url');
    props.onNotify(
      endpointPendingSave() ? `已复制分组端点 ${url}（保存后生效）` : `已复制分组端点 ${url}`,
    );
  };

  const handleCopyClientConfig = () => {
    const groupName = draftName().trim() || props.group()?.name || 'my-group';
    const json = buildGatewayClientConfigJson({
      port: props.gatewayPort(),
      groupName,
      authEnabled: props.authEnabled(),
      authToken: props.authToken(),
    });
    void Clipboard.writeText(json);
    copyState.markCopied('json');
    const suffix = endpointPendingSave() ? '（保存后生效）' : '';
    props.onNotify(
      props.authEnabled()
        ? `已复制客户端接入 JSON（已自动包含 Bearer 鉴权头）${suffix}`
        : `已复制客户端接入 JSON${suffix}`,
    );
  };

  const handleSave = async () => {
    if (saving()) return;
    if (!props.creating() && !dirty()) return;
    errorText.set(null);
    const name = draftName().trim();
    if (!name) {
      errorText.set('请填写分组名称');
      playErrorShake(errorShake);
      return;
    }

    saving.set(true);
    try {
      await props.onSaveGroup(
        {
          name,
          config: {
            servers: draftSelections().map(cloneSelection),
          },
        },
        props.creating() ? null : (props.group()?.id ?? null),
      );
      setDirty(false);
    } catch (err) {
      errorText.set(formatError(err));
    } finally {
      saving.set(false);
    }
  };

  const handleReset = () => {
    errorText.set(null);
    if (props.creating()) {
      setDirty(false);
      props.onCancelCreate();
      return;
    }
    const grp = props.group();
    if (grp) {
      draftName.set(grp.name);
      draftSelections.set(grp.config.servers.map(cloneSelection));
      setDirty(false);
    }
  };

  const hasContent = () => props.creating() || props.group() !== null;
  const canSave = () => !saving() && (props.creating() || dirty());
  const errorShake = createMotion();
  const stageKey = () => (props.creating() ? 'creating' : (props.group()?.id ?? 'empty'));

  return (
    <View class="relative flex-1 overflow-hidden" style={{ backgroundColor: palette().canvasBg }}>
      <StageReveal triggerKey={stageKey} class="relative flex-1">
        {!hasContent() ? (
          <View class="flex-1 items-center justify-center px-10">
            <Icon name="folder" size={28} color={palette().textTertiary} />
            <Text class="mt-3 text-[15px] font-medium" style={{ color: palette().textPrimary }}>
              选择或创建一个服务分组
            </Text>
            <Text
              class="mt-1.5 max-w-[360px] text-center text-[13px] leading-5"
              style={{ color: palette().textTertiary }}
            >
              可按工作场景精细勾选每个服务的工具、提示词与资源，生成独立聚合端点；增删改分组实时生效，不断开正在工作的客户端。
            </Text>
            <Button
              onPress={props.onStartCreate}
              class="mt-4 h-[34px] flex-row items-center gap-1.5 rounded-full px-4"
              style={[{ backgroundColor: palette().brand }, pressTransitionStyle()]}
              hoverStyle={{ opacity: 0.92 }}
              activeStyle={pressActiveStyle(0.96)}
            >
              <Icon name="plus" size={14.5} color="#ffffff" />
              <Text class="text-[13px] font-semibold text-white">新建分组</Text>
            </Button>
          </View>
        ) : (
          <Scroll class="absolute inset-0" contentClass="pt-[68px] pb-10 px-9 gap-5 grow">
            {/* 顶部元信息 */}
            <View class="flex-row items-center justify-center gap-2">
              <Text class="text-[12.5px]" style={{ color: palette().textTertiary }}>
                {props.creating() ? '新建分组草稿' : `已选 ${draftSelections().length} 个服务`}
                {dirty() ? ' · 有未保存修改' : ' · 实时生效，无需重启网关'}
              </Text>
            </View>

            {/* 分组名称与聚合端点 */}
            <View class="flex-col gap-3">
              <View class="flex-col gap-1.5">
                <Text class="text-[12px] font-medium" style={{ color: palette().textTertiary }}>
                  分组名称（决定聚合端点路径）
                </Text>
                <View
                  class="h-10 justify-center rounded-xl px-3.5"
                  style={[
                    {
                      backgroundColor: palette().groupedSurface,
                      borderWidth: 1,
                      borderColor: palette().hairline,
                    },
                    colorTransitionStyle(MOTION_DURATION.fast),
                  ]}
                  focusWithinStyle={inputFocusStyle(dark())}
                >
                  <Input
                    value={draftName()}
                    autoCorrect={false}
                    autoCapitalize="none"
                    onChange={(e) => {
                      draftName.set(e.value);
                      setDirty(true);
                    }}
                    onSubmit={() => void handleSave()}
                    placeholder="例如：dev-tools"
                    class="text-[15px] font-semibold text-foreground"
                  />
                </View>
              </View>

              <View
                class="flex-row items-center justify-between gap-2 rounded-[12px] px-3.5 py-2.5"
                style={{ backgroundColor: palette().groupedSurface }}
              >
                <View selectable class="min-w-0 flex-1 flex-row items-center gap-2">
                  <Text
                    class="min-w-0 shrink text-[12.5px]"
                    style={{
                      color: palette().textSecondary,
                      fontFamily: 'SF Mono, Menlo, monospace',
                      numberOfLines: 1,
                    }}
                  >
                    {endpointUrl()}
                  </Text>
                  {endpointPendingSave() && (
                    <Text
                      class="shrink-0 text-[11px] font-medium"
                      style={{ color: palette().statusConnectingText }}
                    >
                      保存后生效
                    </Text>
                  )}
                </View>
                <View class="shrink-0 flex-row items-center gap-1.5">
                  <Button
                    tooltip={glassTooltip('复制分组端点 URL', 'bottom')}
                    onPress={handleCopyEndpoint}
                    class="h-7 flex-row items-center gap-1 rounded-lg px-2.5"
                    style={[
                      {
                        backgroundColor: dark() ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
                      },
                      pressTransitionStyle(),
                    ]}
                    hoverStyle={subtleHoverStyle(dark())}
                    activeStyle={pressActiveStyle(0.95)}
                  >
                    <CopyIcon
                      copied={copyState.isCopied('url')}
                      size={12.5}
                      color={palette().iconSecondary}
                    />
                    <Text class="text-[11.5px]" style={{ color: palette().textSecondary }}>
                      {copyState.isCopied('url') ? '已复制' : '复制 URL'}
                    </Text>
                  </Button>
                  <Button
                    tooltip={glassTooltip('复制客户端接入 JSON（自动含鉴权头）', 'bottom')}
                    onPress={handleCopyClientConfig}
                    class="h-7 flex-row items-center gap-1 rounded-lg px-2.5"
                    style={[{ backgroundColor: palette().brandSoft }, pressTransitionStyle()]}
                    hoverStyle={{ opacity: 0.9 }}
                    activeStyle={pressActiveStyle(0.95)}
                  >
                    <CopyIcon
                      copied={copyState.isCopied('json')}
                      size={12.5}
                      color={palette().brandText}
                    />
                    <Text class="text-[11.5px] font-medium" style={{ color: palette().brandText }}>
                      {copyState.isCopied('json') ? '已复制' : '复制接入 JSON'}
                    </Text>
                  </Button>
                </View>
              </View>
            </View>

            <Collapsible
              open={Boolean(errorText())}
              reveal
              revealSpring={MOTION_SPRING.disclosure}
              content={
                <View style={errorShake.style}>
                  {errorText() && (
                    <View
                      class="rounded-[12px] px-3.5 py-2.5"
                      style={{ backgroundColor: palette().statusErrorBg }}
                    >
                      <Text class="text-[12.5px]" style={{ color: palette().statusErrorText }}>
                        {errorText()}
                      </Text>
                    </View>
                  )}
                </View>
              }
            />

            <View class="h-[1px]" style={{ backgroundColor: palette().hairline }} />

            {/* 服务与能力勾选区 */}
            <View class="flex-col gap-3">
              <View class="flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <Text class="text-[13px] font-semibold" style={{ color: palette().textPrimary }}>
                  包含的 MCP 服务与能力筛选
                </Text>
                <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                  开启服务默认暴露全部能力，可展开按需裁剪
                </Text>
              </View>

              {props.servers().length === 0 ? (
                <View
                  class="items-center rounded-[14px] py-10"
                  style={{ backgroundColor: palette().groupedSurface }}
                >
                  <Text class="text-[13px]" style={{ color: palette().textTertiary }}>
                    请先在「全部服务」中添加 MCP 服务
                  </Text>
                </View>
              ) : (
                <View class="flex-col gap-2.5">
                  {props.servers().map((server) => {
                    const selected = () => hasServer(server.id);
                    const expanded = () => selected() && Boolean(expandedServers()[server.id]);
                    const totalTools = () => capsOf(server.id, 'tools').length;
                    const totalPrompts = () => capsOf(server.id, 'prompts').length;
                    const totalResources = () => capsOf(server.id, 'resources').length;

                    return (
                      <View
                        class="flex-col overflow-hidden rounded-[14px]"
                        style={[
                          {
                            backgroundColor: palette().groupedSurface,
                            borderWidth: 1,
                            borderColor: selected() ? palette().brandSoft : palette().hairline,
                          },
                          colorTransitionStyle(MOTION_DURATION.fast),
                        ]}
                      >
                        <View class="flex-row items-center justify-between gap-3 px-4 py-3">
                          <View class="min-w-0 flex-1 flex-row items-center gap-3">
                            <AppSwitch
                              checked={selected()}
                              accessibilityLabel={`在分组中包含 ${server.name}`}
                              onChange={(checked) => toggleServer(server, checked)}
                            />
                            <View class="min-w-0 flex-1 flex-col gap-0.5">
                              <View class="flex-row items-center gap-2">
                                <Text
                                  class="min-w-0 shrink text-[14px] font-semibold"
                                  style={{ color: palette().textPrimary, numberOfLines: 1 }}
                                >
                                  {server.name}
                                </Text>
                                <StatusDot status={server.status} size={6.5} />
                                <Text
                                  class="text-[11.5px]"
                                  style={{ color: palette().textTertiary }}
                                >
                                  {statusLabel(server.status)}
                                </Text>
                              </View>
                              <Text
                                class="text-[11.5px]"
                                style={{
                                  color: palette().textTertiary,
                                  fontFamily: 'SF Mono, Menlo, monospace',
                                }}
                              >
                                {selected()
                                  ? `工具 ${categorySummary(server.id, 'tools')} · 提示词 ${categorySummary(server.id, 'prompts')} · 资源 ${categorySummary(server.id, 'resources')}`
                                  : `${totalTools()} 工具 · ${totalPrompts()} 提示词 · ${totalResources()} 资源`}
                              </Text>
                            </View>
                          </View>

                          {/* 仅已加入分组的服务允许展开精细筛选，消除未加入却可勾选的幽灵态 */}
                          {selected() && (
                            <Button
                              onPress={() =>
                                expandedServers.update((prev) => ({
                                  ...prev,
                                  [server.id]: !prev[server.id],
                                }))
                              }
                              class="h-7 flex-row items-center gap-1 rounded-lg px-2"
                              style={pressTransitionStyle()}
                              hoverStyle={rowHoverStyle(dark())}
                              activeStyle={pressActiveStyle(0.95)}
                            >
                              <Text class="text-[12px]" style={{ color: palette().textSecondary }}>
                                {expanded() ? '收起' : '筛选能力'}
                              </Text>
                              <AnimatedChevron
                                open={expanded()}
                                size={13.5}
                                color={palette().textTertiary}
                              />
                            </Button>
                          )}
                        </View>

                        <Collapsible
                          open={expanded()}
                          reveal
                          revealSpring={MOTION_SPRING.disclosure}
                          content={
                            <View
                              class="flex-col gap-4 px-4 py-3.5"
                              style={{ borderTopWidth: 1, borderColor: palette().hairline }}
                            >
                              {(['tools', 'prompts', 'resources'] as const).map((cat) => {
                                const items = () => capsOf(server.id, cat);
                                const sel = () => selectionFor(server.id);
                                const isAllMode = () => {
                                  const currentSel = sel();
                                  if (!currentSel) return true;
                                  return currentSel[cat] === null || currentSel[cat] === undefined;
                                };

                                if (cat !== 'tools' && items().length === 0 && isAllMode()) {
                                  return null;
                                }

                                return (
                                  <View class="flex-col gap-2">
                                    <View class="flex-row items-center justify-between gap-2">
                                      <View class="flex-row items-center gap-2">
                                        <Text
                                          class="text-[12.5px] font-semibold"
                                          style={{ color: palette().textPrimary }}
                                        >
                                          {categoryLabel(cat)}
                                        </Text>
                                        <Text
                                          class="text-[11.5px]"
                                          style={{ color: palette().textTertiary }}
                                        >
                                          {isAllMode()
                                            ? '自动包含此服务的全部能力（含未来新增）'
                                            : `仅暴露已勾选的 ${(sel()?.[cat] ?? []).length} 项`}
                                        </Text>
                                      </View>

                                      <View class="flex-row items-center gap-1">
                                        <Button
                                          selected={isAllMode()}
                                          onPress={() => setCategoryAll(server, cat)}
                                          class="rounded-md px-2 py-0.5"
                                          style={[
                                            {
                                              backgroundColor: isAllMode()
                                                ? palette().brandSoft
                                                : dark()
                                                  ? 'rgba(255,255,255,0.06)'
                                                  : 'rgba(0,0,0,0.045)',
                                            },
                                            colorTransitionStyle(MOTION_DURATION.fast),
                                          ]}
                                        >
                                          <Text
                                            class="text-[11.5px] font-medium"
                                            style={{
                                              color: isAllMode()
                                                ? palette().brandText
                                                : palette().textSecondary,
                                            }}
                                          >
                                            全部同步
                                          </Text>
                                        </Button>
                                        <Button
                                          selected={!isAllMode()}
                                          onPress={() => setCategoryCustom(server, cat)}
                                          class="rounded-md px-2 py-0.5"
                                          style={[
                                            {
                                              backgroundColor: !isAllMode()
                                                ? palette().brandSoft
                                                : dark()
                                                  ? 'rgba(255,255,255,0.06)'
                                                  : 'rgba(0,0,0,0.045)',
                                            },
                                            colorTransitionStyle(MOTION_DURATION.fast),
                                          ]}
                                        >
                                          <Text
                                            class="text-[11.5px] font-medium"
                                            style={{
                                              color: !isAllMode()
                                                ? palette().brandText
                                                : palette().textSecondary,
                                            }}
                                          >
                                            自选
                                          </Text>
                                        </Button>
                                        {!isAllMode() && items().length > 0 && (
                                          <Button
                                            onPress={() => setCategoryNone(server, cat)}
                                            class="rounded-md px-2 py-0.5"
                                            style={pressTransitionStyle()}
                                            hoverStyle={rowHoverStyle(dark())}
                                          >
                                            <Text
                                              class="text-[11.5px]"
                                              style={{ color: palette().textTertiary }}
                                            >
                                              清空
                                            </Text>
                                          </Button>
                                        )}
                                      </View>
                                    </View>

                                    {items().length === 0 ? (
                                      <Text
                                        class="text-[12px]"
                                        style={{ color: palette().textTertiary }}
                                      >
                                        暂无已发现能力（保持「全部同步」时，服务连接后将自动暴露所有能力）
                                      </Text>
                                    ) : (
                                      <View class="flex-col gap-1.5">
                                        {items().map((cap) => {
                                          const checked = () =>
                                            isCapabilitySelected(server.id, cat, cap.capabilityKey);
                                          return (
                                            <Checkbox
                                              checked={checked()}
                                              onChange={(e) =>
                                                toggleCapability(
                                                  server,
                                                  cat,
                                                  cap.capabilityKey,
                                                  e.checked,
                                                )
                                              }
                                              class="flex-row items-start gap-2.5 rounded-lg px-2.5 py-2"
                                              style={{
                                                backgroundColor: dark()
                                                  ? 'rgba(255,255,255,0.03)'
                                                  : 'rgba(255,255,255,0.65)',
                                              }}
                                              indicatorClass="mt-0.5 h-4 w-4 shrink-0 items-center justify-center rounded-[5px]"
                                              indicatorStyle={[
                                                {
                                                  backgroundColor: checked()
                                                    ? palette().brand
                                                    : 'transparent',
                                                  borderWidth: 1.5,
                                                  borderColor: checked()
                                                    ? palette().brand
                                                    : palette().textTertiary,
                                                },
                                                colorTransitionStyle(MOTION_DURATION.fast),
                                              ]}
                                              indicator={
                                                checked() ? (
                                                  <Icon name="check" size={11} color="#ffffff" />
                                                ) : undefined
                                              }
                                            >
                                              <View class="min-w-0 flex-1 flex-col gap-0.5">
                                                <Text
                                                  class="text-[12.5px] font-medium"
                                                  style={{
                                                    color: palette().textPrimary,
                                                    fontFamily: 'SF Mono, Menlo, monospace',
                                                    numberOfLines: 1,
                                                  }}
                                                >
                                                  {cap.name ?? cap.capabilityKey}
                                                </Text>
                                                {cap.description && (
                                                  <Text
                                                    class="text-[11.5px] leading-4"
                                                    style={{
                                                      color: palette().textSecondary,
                                                      numberOfLines: 2,
                                                    }}
                                                  >
                                                    {cap.description}
                                                  </Text>
                                                )}
                                              </View>
                                            </Checkbox>
                                          );
                                        })}
                                      </View>
                                    )}
                                  </View>
                                );
                              })}
                            </View>
                          }
                        />
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          </Scroll>
        )}
      </StageReveal>

      {/* 顶部悬浮 Liquid Glass 工具栏（左侧收起详情，右侧保存/更多） */}
      {hasContent() && (
        <View class="absolute top-0 left-0 right-0" style={{ pointerEvents: 'box-none' }}>
          <TitleBar class="h-[56px] w-full flex-row items-center justify-between gap-2 px-4">
            <Button
              accessibilityLabel="收起详情"
              tooltip={glassTooltip('收起详情', 'bottom')}
              onPress={props.onClose}
              class="h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full"
              style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
              hoverStyle={glassHoverStyle(dark())}
              activeStyle={pressActiveStyle(0.92)}
            >
              <Icon name="x" size={15.5} color={palette().iconSecondary} />
            </Button>

            <View class="flex-row items-center gap-2">
              {(dirty() || props.creating()) && (
                <Button
                  onPress={handleReset}
                  class="h-[34px] items-center justify-center rounded-full px-3.5"
                  style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
                  hoverStyle={glassHoverStyle(dark())}
                  activeStyle={pressActiveStyle(0.95)}
                >
                  <Text class="text-[13px] font-medium" style={{ color: palette().textSecondary }}>
                    {props.creating() ? '取消' : '还原'}
                  </Text>
                </Button>
              )}

              <Button
                disabled={!canSave()}
                onPress={() => void handleSave()}
                class="h-[34px] flex-row items-center gap-1.5 rounded-full px-4 disabled:opacity-40"
                style={[{ backgroundColor: palette().brand }, pressTransitionStyle()]}
                hoverStyle={{ opacity: 0.92 }}
                activeStyle={pressActiveStyle(0.95)}
              >
                <Icon name="check" size={14} color="#ffffff" />
                <Text class="text-[13px] font-semibold text-white">
                  {saving() ? '保存中…' : props.creating() ? '创建分组' : '保存更改'}
                </Text>
              </Button>

              {!props.creating() &&
                props.group() &&
                (() => {
                  const popMotion = () => popoverMotionProps('bottom');
                  return (
                    <Popover
                      open={moreMenuOpen()}
                      onOpenChange={(e) => moreMenuOpen.set(e.open)}
                      placement="bottom"
                      align="end"
                      offset={8}
                      popupClass="w-[168px] rounded-[14px] p-1.5"
                      popupStyle={[pureGlassStyle({ fallbackBlur: 26 }), popMotion().baseTransition]}
                      popupStartingStyle={popMotion().popupStartingStyle}
                      popupEndingStyle={popMotion().popupEndingStyle}
                      trigger={
                        <Button
                          accessibilityLabel="更多分组操作"
                          tooltip={glassTooltip('更多分组操作', 'bottom')}
                          class="h-[34px] w-[34px] items-center justify-center rounded-full"
                          style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
                          hoverStyle={glassHoverStyle(dark())}
                          activeStyle={pressActiveStyle(0.92)}
                        >
                          <Icon name="more" size={18.5} color={palette().iconPrimary} />
                        </Button>
                      }
                    >
                      <View class="flex-col gap-0.5">
                        <Button
                          onPress={() => {
                            moreMenuOpen.set(false);
                            handleCopyClientConfig();
                          }}
                          class="h-8 flex-row items-center gap-2 rounded-lg px-2.5"
                          style={colorTransitionStyle(MOTION_DURATION.fast)}
                          hoverStyle={rowHoverStyle(dark())}
                        >
                          <Icon name="copy" size={14} color={palette().iconSecondary} />
                          <Text class="text-[13px]" style={{ color: palette().textPrimary }}>
                            复制接入 JSON
                          </Text>
                        </Button>
                        <View class="my-1 h-[1px]" style={{ backgroundColor: palette().hairline }} />
                        <Button
                          onPress={() => {
                            moreMenuOpen.set(false);
                            const g = props.group();
                            if (g) void props.onDeleteGroup(g.id);
                          }}
                          class="h-8 flex-row items-center gap-2 rounded-lg px-2.5"
                          style={colorTransitionStyle(MOTION_DURATION.fast)}
                          hoverStyle={{ backgroundColor: palette().statusErrorBg }}
                        >
                          <Icon name="trash" size={14} color={palette().statusErrorDot} />
                          <Text class="text-[13px]" style={{ color: palette().statusErrorText }}>
                            删除此分组…
                          </Text>
                        </Button>
                      </View>
                    </Popover>
                  );
                })()}
            </View>
          </TitleBar>
        </View>
      )}
    </View>
  );
}
