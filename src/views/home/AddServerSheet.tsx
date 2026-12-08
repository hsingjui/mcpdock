import type { ImportResult, McpServerInput } from 'core';
import {
  Clipboard,
  colorScheme,
  createMotion,
  effect,
  keymap,
  reduceMotion,
  Scroll,
  signal,
  Text,
  View,
} from 'nsh';
import { AlertDialog, Button, Collapsible, Dialog, Input, Tab, Tabs } from 'nsh/base';

import {
  colorTransitionStyle,
  inputFocusStyle,
  MOTION_DURATION,
  MOTION_EASING_TUPLE,
  MOTION_SPRING,
  playErrorShake,
  pressActiveStyle,
  pressTransitionStyle,
  rowHoverStyle,
  segmentedIndicatorStyle,
  subtleHoverStyle,
} from '../../motion';
import type { McpJsonImportSummary } from '../../state/dock';
import {
  detectJsonImportKind,
  previewBackupJson,
  tryParseMcpPreview,
} from '../../state/importParser';
import {
  formatCommandLine,
  formatError,
  inferTransportAndName,
  type KeyValueRow,
  parseKeyValueText,
  type ServerView,
  splitCommandLine,
  type TransportType,
} from '../../state/types';
import { pureGlassStyle, semanticPalette } from '../../theme';
import { AnimatedChevron } from '../../ui/AnimatedChevron';
import { AppSwitch } from '../../ui/AppSwitch';
import { Icon } from '../../ui/Icon';
import { StageReveal } from '../../ui/StageReveal';

export interface AddServerSheetProps {
  open: () => boolean;
  initialMode: () => 'manual' | 'import';
  editingServer: () => ServerView | null;
  existingServerNames: () => string[];
  onClose: () => void;
  onSaveServer: (input: McpServerInput, editingId: number | null) => Promise<void>;
  onImportJson: (jsonText: string) => Promise<McpJsonImportSummary>;
  onImportBackupContent: (jsonText: string) => Promise<ImportResult>;
}

const SAMPLE_IMPORT_JSON = `{
  "mcpServers": {
    "memory-bank": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-memory"]
    }
  }
}`;

export function AddServerSheet(props: AddServerSheetProps) {
  const mode = signal<'manual' | 'import'>('manual');
  const name = signal('');
  const nameManuallyEdited = signal(false);
  const transport = signal<TransportType>('stdio');
  const transportManual = signal(false);
  const enabled = signal(true);
  const endpoint = signal('');
  const kvRows = signal<KeyValueRow[]>([]);
  const extraExpanded = signal(false);
  const pasteBoxOpen = signal(false);
  const pasteBoxText = signal('');

  const importText = signal('');
  const clipboardAutofilled = signal(false);
  const errorText = signal<string | null>(null);
  const importSummary = signal<McpJsonImportSummary | null>(null);
  const backupImported = signal<ImportResult | null>(null);
  const submitting = signal(false);
  const cardMotion = createMotion();
  const errorShake = createMotion();
  let nextRowId = 1;

  const setValidationError = (msg: string) => {
    errorText.set(msg);
    playErrorShake(errorShake);
  };

  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());

  const isEditing = () => props.editingServer() !== null;
  const currentMode = () => (isEditing() ? 'manual' : props.open() ? mode() : props.initialMode());

  const recordToRows = (rec: Record<string, string>): KeyValueRow[] =>
    Object.entries(rec).map(([key, value]) => ({
      id: nextRowId++,
      key,
      value,
    }));

  const canonicalRecordJson = (rec: Record<string, string>): string => {
    const entries = Object.entries(rec)
      .map(([k, v]) => [k.trim(), v] as const)
      .filter(([k]) => k.length > 0)
      .sort(([a], [b]) => a.localeCompare(b));
    return JSON.stringify(Object.fromEntries(entries));
  };

  const targetEndpointText = (target: ServerView): string =>
    target.transport === 'stdio' ? formatCommandLine(target.command, target.args) : target.url;

  const hasUnsavedDraft = (): boolean => {
    if (submitting() || importSummary() || backupImported()) return false;
    const target = props.editingServer();
    if (currentMode() === 'import') {
      return importText().trim().length > 0 && !clipboardAutofilled();
    }
    if (target) {
      const currentKv: Record<string, string> = {};
      for (const row of kvRows()) {
        const k = row.key.trim();
        if (k) currentKv[k] = row.value;
      }
      const originalKv = target.transport === 'stdio' ? target.env : target.headers;
      return (
        name().trim() !== target.name ||
        endpoint().trim() !== targetEndpointText(target) ||
        transport() !== target.transport ||
        enabled() !== target.enabled ||
        canonicalRecordJson(currentKv) !== canonicalRecordJson(originalKv)
      );
    }
    return (
      name().trim().length > 0 ||
      endpoint().trim().length > 0 ||
      kvRows().some((r) => r.key.trim().length > 0 || r.value.trim().length > 0)
    );
  };

  const requestClose = async () => {
    if (hasUnsavedDraft()) {
      const res = await AlertDialog.show({
        title: '放弃未保存的内容？',
        description: '当前填写的配置尚未保存，关闭后将被清空。',
        actions: [
          { id: 'stay', label: '继续编辑', role: 'cancel' },
          { id: 'discard', label: '放弃并关闭', role: 'destructive' },
        ],
      });
      if (res.action !== 'discard') return;
    }
    props.onClose();
  };

  // 弹窗打开时保证输入框聚焦态下按 Escape 也能一致走 requestClose 流程
  effect(() => {
    if (!props.open()) return;
    return keymap.bind(
      'escape',
      () => {
        void requestClose();
      },
      { when: 'always', overFocused: true },
    );
  });

  const tryAutofillFromClipboard = async () => {
    try {
      const has = await Clipboard.hasText();
      if (!has) return;
      const text = (await Clipboard.readText()).trim();
      if (!text) return;
      const kind = detectJsonImportKind(text);
      if (kind === 'mcp' || kind === 'backup') {
        importText.set(text);
        clipboardAutofilled.set(true);
      }
    } catch {
      // 忽略剪贴板权限受限
    }
  };

  const resetFormForOpen = () => {
    errorText.set(null);
    importSummary.set(null);
    backupImported.set(null);
    submitting.set(false);
    pasteBoxOpen.set(false);
    pasteBoxText.set('');
    clipboardAutofilled.set(false);

    const target = props.editingServer();
    if (target) {
      mode.set('manual');
      name.set(target.name);
      nameManuallyEdited.set(true);
      transport.set(target.transport);
      transportManual.set(true);
      enabled.set(target.enabled);
      endpoint.set(targetEndpointText(target));
      const rawExtra = target.transport === 'stdio' ? target.env : target.headers;
      const rows = recordToRows(rawExtra);
      kvRows.set(rows);
      extraExpanded.set(rows.length > 0);
      importText.set('');
    } else {
      const initial = props.initialMode();
      mode.set(initial);
      name.set('');
      nameManuallyEdited.set(false);
      transport.set('stdio');
      transportManual.set(false);
      enabled.set(true);
      endpoint.set('');
      kvRows.set([]);
      extraExpanded.set(false);
      importText.set('');
      if (initial === 'import') {
        void tryAutofillFromClipboard();
      }
    }
  };

  let wasOpen = false;
  effect(() => {
    const isOpen = props.open();
    if (isOpen && !wasOpen) {
      resetFormForOpen();
    }
    wasOpen = isOpen;
  });

  const handleOpen = () => {
    if (reduceMotion()) {
      void cardMotion.play({
        keyframes: { opacity: [0.35, 1] },
        duration: MOTION_DURATION.exit,
        easing: MOTION_EASING_TUPLE.outExpo,
        ignoreReduceMotion: true,
      });
    } else {
      void cardMotion.play({
        keyframes: {
          opacity: [0, 1],
          translateY: [10, 0],
          scale: [0.968, 1],
        },
        duration: MOTION_DURATION.emphasis,
        easing: MOTION_EASING_TUPLE.iosSheet,
      });
    }
  };

  const handleEndpointChange = (val: string) => {
    endpoint.set(val);
    errorText.set(null);

    // 如果用户在「手动填写」框里直接粘入合法 JSON 配置，自动切到导入模式并预填
    const trimmed = val.trim();
    if (!isEditing() && trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const kind = detectJsonImportKind(trimmed);
      if (kind === 'mcp' || kind === 'backup') {
        importText.set(trimmed);
        endpoint.set('');
        mode.set('import');
        return;
      }
    }

    const inferred = inferTransportAndName(val);
    if (inferred.transport && !transportManual()) {
      transport.set(inferred.transport);
    }
    if (!nameManuallyEdited() && !isEditing() && inferred.suggestedName) {
      name.set(inferred.suggestedName);
    }
  };

  const addKvRow = () => {
    extraExpanded.set(true);
    kvRows.update((rows) => [...rows, { id: nextRowId++, key: '', value: '' }]);
  };

  const updateKvRow = (id: number, field: 'key' | 'value', val: string) => {
    kvRows.update((rows) => rows.map((r) => (r.id === id ? { ...r, [field]: val } : r)));
  };

  const removeKvRow = (id: number) => {
    kvRows.update((rows) => rows.filter((r) => r.id !== id));
  };

  const handleApplyPastedKv = () => {
    errorText.set(null);
    try {
      const parsed = parseKeyValueText(pasteBoxText());
      const entries = Object.entries(parsed);
      if (entries.length === 0) {
        setValidationError('未识别到有效的键值对，支持 KEY=VALUE、Header: Value 或 JSON 对象');
        return;
      }
      kvRows.update((rows) => {
        const merged = new Map<string, string>();
        for (const r of rows) {
          if (r.key.trim()) merged.set(r.key.trim(), r.value);
        }
        for (const [k, v] of entries) {
          merged.set(k, v);
        }
        return Array.from(merged.entries()).map(([key, value]) => ({
          id: nextRowId++,
          key,
          value,
        }));
      });
      pasteBoxText.set('');
      pasteBoxOpen.set(false);
    } catch (err) {
      errorText.set(formatError(err));
    }
  };

  const serializeKvRows = (): string => {
    const out: Record<string, string> = {};
    for (const row of kvRows()) {
      const k = row.key.trim();
      if (!k) continue;
      out[k] = row.value;
    }
    return JSON.stringify(out);
  };

  const detectedImportKind = () => detectJsonImportKind(importText());

  const mcpPreviewInfo = () => {
    if (detectedImportKind() !== 'mcp') return null;
    const bundle = tryParseMcpPreview(importText());
    if (!bundle) return null;
    const existing = new Set(props.existingServerNames());
    const valid = bundle.servers.filter((s) => !s.error && !existing.has(s.name)).length;
    const skipped = bundle.servers.filter((s) => !s.error && existing.has(s.name)).length;
    const invalid = bundle.servers.filter((s) => Boolean(s.error)).length;
    return { valid, skipped, invalid, groups: bundle.groups.length };
  };

  const backupPreviewInfo = () => {
    if (detectedImportKind() !== 'backup') return null;
    try {
      return previewBackupJson(importText());
    } catch {
      return null;
    }
  };

  const handleSubmit = async () => {
    if (submitting()) return;
    errorText.set(null);
    importSummary.set(null);
    backupImported.set(null);

    if (currentMode() === 'manual') {
      const trimmedEndpoint = endpoint().trim();
      if (!trimmedEndpoint) {
        setValidationError(
          transport() === 'stdio' ? '请填写启动命令，例如 npx -y ...' : '请填写远程端点 URL',
        );
        return;
      }

      const inferred = inferTransportAndName(trimmedEndpoint);
      const trimmedName = name().trim() || inferred.suggestedName;
      if (!trimmedName) {
        setValidationError('请填写服务名称');
        return;
      }

      let input: McpServerInput;
      try {
        const extraJson = serializeKvRows();
        if (transport() === 'stdio') {
          const { command, args } = splitCommandLine(trimmedEndpoint);
          if (!command) {
            setValidationError('启动命令不能为空');
            return;
          }
          input = {
            name: trimmedName,
            enabled: enabled(),
            transportType: 'stdio',
            command,
            args: JSON.stringify(args),
            env: extraJson,
            url: null,
            headers: '{}',
          };
        } else {
          if (!/^https?:\/\/\S+/i.test(trimmedEndpoint)) {
            setValidationError('远程 HTTP 端点必须以 http:// 或 https:// 开头');
            return;
          }
          input = {
            name: trimmedName,
            enabled: enabled(),
            transportType: 'streamable_http',
            command: null,
            args: '[]',
            env: '{}',
            url: trimmedEndpoint,
            headers: extraJson,
          };
        }
      } catch (err) {
        errorText.set(formatError(err));
        return;
      }

      submitting.set(true);
      try {
        await props.onSaveServer(input, props.editingServer()?.id ?? null);
        props.onClose();
      } catch (err) {
        errorText.set(formatError(err));
      } finally {
        submitting.set(false);
      }
      return;
    }

    // 导入模式：系统自动区分「MCPDock 完整备份」与「MCP / MCPHub 配置」
    const rawText = importText().trim();
    if (!rawText) {
      setValidationError('请粘贴 MCP JSON 配置或完整备份内容');
      return;
    }

    if (detectJsonImportKind(rawText) === 'backup') {
      let preview: ReturnType<typeof previewBackupJson>;
      try {
        preview = previewBackupJson(rawText);
      } catch (err) {
        errorText.set(formatError(err));
        return;
      }
      const riskNotes = [
        `将尝试导入 ${preview.serverCount} 个服务、${preview.groupCount} 个分组（同名项自动跳过）。`,
        preview.hasSettings ? '该备份包含应用设置，将覆盖当前端口、鉴权、代理等设置。' : null,
        preview.enabledStdioCommands.length > 0
          ? `导入后将自动启动 ${preview.enabledStdioCommands.length} 个本地 STDIO 命令：${preview.enabledStdioCommands.slice(0, 3).join('、')}${preview.enabledStdioCommands.length > 3 ? ' 等' : ''}。`
          : null,
      ]
        .filter(Boolean)
        .join('\n');

      const confirm = await AlertDialog.show({
        title: '确认导入完整备份？',
        description: riskNotes,
        actions: [
          { id: 'cancel', label: '取消', role: 'cancel' },
          { id: 'confirm', label: '确认导入', role: 'default' },
        ],
      });
      if (confirm.action !== 'confirm') return;

      submitting.set(true);
      try {
        const res = await props.onImportBackupContent(rawText);
        backupImported.set(res);
      } catch (err) {
        errorText.set(formatError(err));
      } finally {
        submitting.set(false);
      }
      return;
    }

    submitting.set(true);
    try {
      const summary = await props.onImportJson(rawText);
      importSummary.set(summary);
      const hasIssues =
        summary.servers.failed.length > 0 ||
        summary.groups.failed.length > 0 ||
        summary.servers.skipped.length > 0 ||
        summary.groups.skipped.length > 0;
      if (!hasIssues) {
        props.onClose();
      }
    } catch (err) {
      errorText.set(formatError(err));
    } finally {
      submitting.set(false);
    }
  };

  const inputBoxStyle = () => ({
    backgroundColor: dark() ? 'rgba(0,0,0,0.22)' : 'rgba(15,23,42,0.04)',
    borderWidth: 1,
    borderColor: palette().hairline,
  });

  return (
    <Dialog
      open={props.open()}
      animation="fade"
      closeOnEscape={!hasUnsavedDraft()}
      closeOnBackdropPress={!hasUnsavedDraft()}
      onOpen={handleOpen}
      onOpenChange={(e) => {
        if (!e.open) props.onClose();
      }}
      onCancel={() => {
        if (hasUnsavedDraft()) void requestClose();
      }}
      accessibilityLabel={isEditing() ? '编辑 MCP 服务' : '添加 MCP 服务'}
      backdropClass="bg-black/25 dark:bg-black/45"
    >
      <View class="flex-1 items-center justify-center p-6" style={{ pointerEvents: 'box-none' }}>
        <View
          class="w-[520px] max-h-[650px] flex-col gap-4 rounded-3xl p-5"
          style={[pureGlassStyle({ fallbackBlur: 32 }), cardMotion.style]}
        >
          {/* 标题行 */}
          <View class="flex-row items-center justify-between">
            <Text class="text-[15.5px] font-semibold" style={{ color: palette().textPrimary }}>
              {(() => {
                const target = props.editingServer();
                return target ? `编辑服务 · ${target.name}` : '添加 MCP 服务';
              })()}
            </Text>
            <Button
              accessibilityLabel="关闭弹窗"
              onPress={() => void requestClose()}
              class="h-7 w-7 items-center justify-center rounded-full"
              style={[
                {
                  backgroundColor: dark() ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)',
                },
                pressTransitionStyle(),
              ]}
              hoverStyle={subtleHoverStyle(dark())}
              activeStyle={pressActiveStyle(0.9)}
            >
              <Icon name="x" size={13} color={palette().textSecondary} />
            </Button>
          </View>

          {/* 排错上下文：编辑报错中的服务时保留错误摘要，不被弹窗遮住 */}
          {(() => {
            const errMsg = props.editingServer()?.errorMessage;
            if (!errMsg) return null;
            return (
              <View
                selectable
                class="flex-row items-start gap-2 rounded-xl px-3 py-2"
                style={{ backgroundColor: palette().statusErrorBg }}
              >
                <View class="pt-0.5">
                  <Icon name="alert" size={13.5} color={palette().statusErrorDot} />
                </View>
                <Text
                  class="min-w-0 flex-1 text-[11.5px] leading-4"
                  style={{
                    color: palette().statusErrorText,
                    fontFamily: 'SF Mono, Menlo, monospace',
                    numberOfLines: 3,
                  }}
                >
                  上次连接错误：{errMsg}
                </Text>
              </View>
            );
          })()}

          {/* 模式切换 Tabs（仅新建模式展示） */}
          {!isEditing() && (
            <Tabs
              orientation="horizontal"
              class="h-8 flex-row items-center rounded-full p-[3px]"
              style={{
                backgroundColor: dark() ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.055)',
              }}
              indicatorClass="inset-y-[3px] rounded-full shadow-xs"
              indicatorStyle={segmentedIndicatorStyle(dark())}
            >
              <Tab
                selected={currentMode() === 'manual'}
                onPress={() => {
                  mode.set('manual');
                  errorText.set(null);
                }}
                class="flex-1 h-full items-center justify-center rounded-full"
              >
                <Text
                  class="text-[12px]"
                  style={{
                    color:
                      currentMode() === 'manual' ? palette().textPrimary : palette().textSecondary,
                    fontWeight: currentMode() === 'manual' ? '600' : '500',
                  }}
                >
                  添加单个服务
                </Text>
              </Tab>
              <Tab
                selected={currentMode() === 'import'}
                onPress={() => {
                  mode.set('import');
                  errorText.set(null);
                  if (!importText().trim()) {
                    void tryAutofillFromClipboard();
                  }
                }}
                class="flex-1 h-full items-center justify-center rounded-full"
              >
                <Text
                  class="text-[12px]"
                  style={{
                    color:
                      currentMode() === 'import' ? palette().textPrimary : palette().textSecondary,
                    fontWeight: currentMode() === 'import' ? '600' : '500',
                  }}
                >
                  粘贴 JSON 批量导入
                </Text>
              </Tab>
            </Tabs>
          )}

          <Scroll class="max-h-[430px]" contentClass="flex-col gap-3.5">
            <StageReveal
              triggerKey={currentMode}
              direction={() => (currentMode() === 'import' ? 'right' : 'left')}
              class="flex-col"
            >
              {currentMode() === 'manual' ? (
                <View class="flex-col gap-3.5">
                  {/* 第一字段：命令或 URL，系统自动判断传输协议与服务名 */}
                  <View class="flex-col gap-1.5">
                    <View class="flex-row items-center justify-between gap-2">
                      <Text
                        class="text-[12px] font-medium"
                        style={{ color: palette().textSecondary }}
                      >
                        启动命令或远程 URL
                      </Text>
                      <View class="flex-row items-center gap-1">
                        {(
                          [
                            { key: 'stdio', label: 'STDIO' },
                            { key: 'streamable_http', label: 'HTTP' },
                          ] as const
                        ).map((item) => {
                          const active = () => transport() === item.key;
                          return (
                            <Button
                              selected={active()}
                              onPress={() => {
                                transport.set(item.key);
                                transportManual.set(true);
                              }}
                              class="h-5 items-center justify-center rounded-full px-2"
                              style={[
                                {
                                  backgroundColor: active()
                                    ? palette().brandSoft
                                    : dark()
                                      ? 'rgba(255,255,255,0.06)'
                                      : 'rgba(15,23,42,0.05)',
                                },
                                colorTransitionStyle(MOTION_DURATION.fast),
                              ]}
                            >
                              <Text
                                class="text-[10.5px] font-semibold"
                                style={{
                                  color: active() ? palette().brandText : palette().textTertiary,
                                }}
                              >
                                {item.label}
                              </Text>
                            </Button>
                          );
                        })}
                      </View>
                    </View>
                    <View
                      class="h-9 justify-center rounded-xl px-3"
                      style={[inputBoxStyle(), colorTransitionStyle(MOTION_DURATION.fast)]}
                      focusWithinStyle={inputFocusStyle(dark())}
                    >
                      <Input
                        autoFocus={!isEditing()}
                        autoCorrect={false}
                        autoCapitalize="none"
                        value={endpoint()}
                        onChange={(e) => handleEndpointChange(e.value)}
                        onSubmit={() => void handleSubmit()}
                        placeholder="粘贴 npx/uvx 命令、https://... 端点，或直接粘贴 MCP JSON"
                        class="text-[12.5px] text-foreground"
                        style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                      />
                    </View>
                  </View>

                  {/* 第二字段：服务名称（可由系统自动推导） */}
                  <View class="flex-col gap-1.5">
                    <View class="flex-row items-center justify-between">
                      <Text
                        class="text-[12px] font-medium"
                        style={{ color: palette().textSecondary }}
                      >
                        服务名称
                      </Text>
                      {!isEditing() && !nameManuallyEdited() && name().trim().length > 0 && (
                        <Text class="text-[11px]" style={{ color: palette().textTertiary }}>
                          已根据命令自动推导，可随时修改
                        </Text>
                      )}
                    </View>
                    <View
                      class="h-9 justify-center rounded-xl px-3"
                      style={[inputBoxStyle(), colorTransitionStyle(MOTION_DURATION.fast)]}
                      focusWithinStyle={inputFocusStyle(dark())}
                    >
                      <Input
                        autoCorrect={false}
                        autoCapitalize="none"
                        value={name()}
                        onChange={(e) => {
                          name.set(e.value);
                          nameManuallyEdited.set(e.value.trim().length > 0);
                        }}
                        onSubmit={() => void handleSubmit()}
                        placeholder="例如：memory-bank"
                        class="text-[13px] text-foreground"
                      />
                    </View>
                  </View>

                  {/* 折叠的高级字段：KV 行编辑器（环境变量 / HTTP 请求头） */}
                  <View class="flex-col gap-2">
                    <View class="flex-row items-center justify-between">
                      <Button
                        onPress={() => extraExpanded.update((v) => !v)}
                        class="flex-row items-center gap-1.5 py-0.5"
                      >
                        <AnimatedChevron
                          open={extraExpanded()}
                          size={13}
                          color={palette().textTertiary}
                        />
                        <Text
                          class="text-[12px] font-medium"
                          style={{ color: palette().textSecondary }}
                        >
                          {transport() === 'stdio' ? '环境变量（可选）' : 'HTTP 请求头（可选）'}
                          {kvRows().filter((r) => r.key.trim()).length > 0
                            ? ` · ${kvRows().filter((r) => r.key.trim()).length} 项`
                            : ''}
                        </Text>
                      </Button>
                      {extraExpanded() && (
                        <View class="flex-row items-center gap-2">
                          <Button
                            onPress={() => pasteBoxOpen.update((v) => !v)}
                            class="rounded-md px-2 py-0.5"
                            style={pressTransitionStyle()}
                            hoverStyle={rowHoverStyle(dark())}
                          >
                            <Text class="text-[11.5px]" style={{ color: palette().textSecondary }}>
                              {pasteBoxOpen() ? '取消粘贴' : '批量粘贴 .env / JSON'}
                            </Text>
                          </Button>
                          <Button
                            onPress={addKvRow}
                            class="rounded-md px-2 py-0.5"
                            style={[
                              { backgroundColor: palette().brandSoft },
                              pressTransitionStyle(),
                            ]}
                            hoverStyle={{ opacity: 0.9 }}
                          >
                            <Text
                              class="text-[11.5px] font-medium"
                              style={{ color: palette().brandText }}
                            >
                              + 添加一项
                            </Text>
                          </Button>
                        </View>
                      )}
                    </View>

                    <Collapsible
                      open={extraExpanded()}
                      reveal
                      revealSpring={MOTION_SPRING.disclosure}
                      content={
                        <View class="flex-col gap-2 pt-2">
                          <Collapsible
                            open={pasteBoxOpen()}
                            reveal
                            revealSpring={MOTION_SPRING.disclosure}
                            content={
                              <View class="flex-col gap-1.5 pb-1">
                                <View
                                  class="h-[74px] rounded-xl p-2.5"
                                  style={[
                                    inputBoxStyle(),
                                    colorTransitionStyle(MOTION_DURATION.fast),
                                  ]}
                                  focusWithinStyle={inputFocusStyle(dark())}
                                >
                                  <Input
                                    multiline
                                    autoCorrect={false}
                                    autoCapitalize="none"
                                    value={pasteBoxText()}
                                    onChange={(e) => pasteBoxText.set(e.value)}
                                    placeholder={
                                      transport() === 'stdio'
                                        ? 'API_KEY=sk-...\nBASE_URL=https://...'
                                        : 'Authorization: Bearer ...\nX-Custom-Header: value'
                                    }
                                    class="flex-1 text-[11.5px] text-foreground"
                                    style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                                  />
                                </View>
                                <Button
                                  onPress={handleApplyPastedKv}
                                  class="h-7 self-end items-center justify-center rounded-lg px-3"
                                  style={[
                                    { backgroundColor: palette().brandSoft },
                                    pressTransitionStyle(),
                                  ]}
                                >
                                  <Text
                                    class="text-[11.5px] font-medium"
                                    style={{ color: palette().brandText }}
                                  >
                                    解析并填入
                                  </Text>
                                </Button>
                              </View>
                            }
                          />

                          {kvRows().length === 0 ? (
                            <Button
                              onPress={addKvRow}
                              class="h-9 items-center justify-center rounded-xl border-dashed"
                              style={{
                                borderWidth: 1,
                                borderColor: palette().hairline,
                              }}
                              hoverStyle={rowHoverStyle(dark())}
                            >
                              <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                                点击添加{transport() === 'stdio' ? '环境变量' : '请求头'}（无需手写
                                JSON）
                              </Text>
                            </Button>
                          ) : (
                            <View class="flex-col gap-1.5">
                              {kvRows().map((row) => (
                                <View class="flex-row items-center gap-1.5">
                                  <View
                                    class="h-8 w-[160px] justify-center rounded-lg px-2.5"
                                    style={[
                                      inputBoxStyle(),
                                      colorTransitionStyle(MOTION_DURATION.fast),
                                    ]}
                                    focusWithinStyle={inputFocusStyle(dark())}
                                  >
                                    <Input
                                      autoCorrect={false}
                                      autoCapitalize="none"
                                      value={row.key}
                                      onChange={(e) => updateKvRow(row.id, 'key', e.value)}
                                      placeholder={transport() === 'stdio' ? 'KEY' : 'Header 名称'}
                                      class="text-[12px] text-foreground"
                                      style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                                    />
                                  </View>
                                  <View
                                    class="h-8 min-w-0 flex-1 justify-center rounded-lg px-2.5"
                                    style={[
                                      inputBoxStyle(),
                                      colorTransitionStyle(MOTION_DURATION.fast),
                                    ]}
                                    focusWithinStyle={inputFocusStyle(dark())}
                                  >
                                    <Input
                                      autoCorrect={false}
                                      autoCapitalize="none"
                                      value={row.value}
                                      onChange={(e) => updateKvRow(row.id, 'value', e.value)}
                                      placeholder="值"
                                      class="text-[12px] text-foreground"
                                      style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                                    />
                                  </View>
                                  <Button
                                    accessibilityLabel="删除该项"
                                    onPress={() => removeKvRow(row.id)}
                                    class="h-7 w-7 items-center justify-center rounded-lg"
                                    style={pressTransitionStyle()}
                                    hoverStyle={rowHoverStyle(dark())}
                                    activeStyle={pressActiveStyle(0.9)}
                                  >
                                    <Icon name="x" size={12.5} color={palette().textTertiary} />
                                  </Button>
                                </View>
                              ))}
                            </View>
                          )}
                        </View>
                      }
                    />
                  </View>

                  <View class="flex-row items-center justify-between pt-1">
                    <Text class="text-[12.5px]" style={{ color: palette().textSecondary }}>
                      保存后立即启用并连接
                    </Text>
                    <AppSwitch
                      checked={enabled()}
                      accessibilityLabel="保存后立即启用并连接"
                      onChange={(checked) => enabled.set(checked)}
                    />
                  </View>
                </View>
              ) : (
                <View class="flex-col gap-2.5">
                  <View class="flex-row items-center justify-between gap-2">
                    <Text
                      class="text-[12px] font-medium"
                      style={{ color: palette().textSecondary }}
                    >
                      自动识别 Claude / Cursor、MCPHub 或 MCPDock 完整备份
                    </Text>
                    <Button
                      onPress={() => {
                        importText.set(SAMPLE_IMPORT_JSON);
                        clipboardAutofilled.set(false);
                        importSummary.set(null);
                        backupImported.set(null);
                        errorText.set(null);
                      }}
                      class="rounded-md px-2 py-0.5"
                      style={pressTransitionStyle()}
                      hoverStyle={rowHoverStyle(dark())}
                    >
                      <Text class="text-[11.5px]" style={{ color: palette().textTertiary }}>
                        填入示例
                      </Text>
                    </Button>
                  </View>

                  {clipboardAutofilled() && (
                    <View
                      class="flex-row items-center justify-between rounded-lg px-2.5 py-1.5"
                      style={{ backgroundColor: palette().brandSoft }}
                    >
                      <Text class="text-[11.5px]" style={{ color: palette().brandText }}>
                        已自动从剪贴板识别并填入配置
                      </Text>
                      <Button
                        onPress={() => {
                          importText.set('');
                          clipboardAutofilled.set(false);
                        }}
                      >
                        <Text
                          class="text-[11.5px] font-medium"
                          style={{ color: palette().brandText }}
                        >
                          清空
                        </Text>
                      </Button>
                    </View>
                  )}

                  <View
                    class="h-[168px] rounded-xl p-2.5"
                    style={[inputBoxStyle(), colorTransitionStyle(MOTION_DURATION.fast)]}
                    focusWithinStyle={inputFocusStyle(dark())}
                  >
                    <Input
                      multiline
                      autoCorrect={false}
                      autoCapitalize="none"
                      value={importText()}
                      onChange={(e) => {
                        importText.set(e.value);
                        clipboardAutofilled.set(false);
                        importSummary.set(null);
                        backupImported.set(null);
                        errorText.set(null);
                      }}
                      placeholder={SAMPLE_IMPORT_JSON}
                      class="flex-1 text-[11.5px] text-foreground"
                      style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                    />
                  </View>

                  {/* 实时解析预览 */}
                  {(() => {
                    if (importSummary() || backupImported()) return null;
                    const mcpInfo = mcpPreviewInfo();
                    if (mcpInfo) {
                      return (
                        <View
                          class="flex-row items-center gap-2 rounded-xl px-3 py-2"
                          style={{ backgroundColor: palette().groupedSurface }}
                        >
                          <Icon name="check" size={13} color={palette().brand} />
                          <Text class="text-[12px]" style={{ color: palette().textSecondary }}>
                            已识别 MCP 配置：新增 {mcpInfo.valid} 个服务
                            {mcpInfo.groups > 0 ? `、${mcpInfo.groups} 个分组` : ''}
                            {mcpInfo.skipped > 0 ? `，跳过 ${mcpInfo.skipped} 个同名项` : ''}
                            {mcpInfo.invalid > 0 ? `，${mcpInfo.invalid} 项格式有误` : ''}
                          </Text>
                        </View>
                      );
                    }
                    const backupInfo = backupPreviewInfo();
                    if (backupInfo) {
                      return (
                        <View
                          class="flex-col gap-1 rounded-xl px-3 py-2"
                          style={{ backgroundColor: palette().statusConnectingBg }}
                        >
                          <Text
                            class="text-[12px] font-medium"
                            style={{ color: palette().statusConnectingText }}
                          >
                            已识别为 MCPDock 完整备份（{backupInfo.serverCount} 服务 /{' '}
                            {backupInfo.groupCount} 分组）
                          </Text>
                          {backupInfo.hasSettings && (
                            <Text
                              class="text-[11.5px]"
                              style={{ color: palette().statusConnectingText }}
                            >
                              包含应用设置，导入时会二次确认后再覆盖当前设置。
                            </Text>
                          )}
                        </View>
                      );
                    }
                    return null;
                  })()}

                  {(() => {
                    const res = backupImported();
                    if (!res) return null;
                    return (
                      <View class="rounded-xl p-3" style={{ backgroundColor: palette().brandSoft }}>
                        <Text class="text-[12px] leading-5" style={{ color: palette().brandText }}>
                          备份导入完成：服务导入 {res.servers.imported} / 跳过 {res.servers.skipped}{' '}
                          · 分组导入 {res.groups.imported} / 跳过 {res.groups.skipped}
                          {res.settingsUpdated ? ' · 应用设置已更新' : ''}
                        </Text>
                      </View>
                    );
                  })()}

                  {(() => {
                    const summary = importSummary();
                    if (!summary) return null;
                    return (
                      <View
                        class="flex-col gap-1.5 rounded-xl p-3"
                        style={{ backgroundColor: palette().groupedSurface }}
                      >
                        {summary.servers.imported.length > 0 && (
                          <Text class="text-[12px]" style={{ color: palette().brandText }}>
                            已导入 {summary.servers.imported.length} 个服务：
                            {summary.servers.imported.join('、')}
                          </Text>
                        )}
                        {summary.servers.skipped.length > 0 && (
                          <Text
                            class="text-[12px]"
                            style={{ color: palette().statusConnectingText }}
                          >
                            已跳过 {summary.servers.skipped.length} 个同名服务：
                            {summary.servers.skipped.join('、')}
                          </Text>
                        )}
                        {summary.servers.failed.map((f) => (
                          <Text class="text-[12px]" style={{ color: palette().statusErrorText }}>
                            失败 · {f.name}: {f.error}
                          </Text>
                        ))}
                        {summary.groups.imported.length > 0 && (
                          <Text class="text-[12px]" style={{ color: palette().brandText }}>
                            已导入 {summary.groups.imported.length} 个分组：
                            {summary.groups.imported.join('、')}
                          </Text>
                        )}
                        {summary.groups.skipped.length > 0 && (
                          <Text
                            class="text-[12px]"
                            style={{ color: palette().statusConnectingText }}
                          >
                            已跳过 {summary.groups.skipped.length} 个同名分组：
                            {summary.groups.skipped.join('、')}
                          </Text>
                        )}
                        {summary.groups.failed.map((f) => (
                          <Text class="text-[12px]" style={{ color: palette().statusErrorText }}>
                            分组失败 · {f.name}: {f.error}
                          </Text>
                        ))}
                      </View>
                    );
                  })()}
                </View>
              )}
            </StageReveal>
          </Scroll>

          <Collapsible
            open={Boolean(errorText())}
            reveal
            revealSpring={MOTION_SPRING.disclosure}
            content={
              <View style={errorShake.style}>
                {errorText() && (
                  <Text class="text-[12px]" style={{ color: palette().statusErrorText }}>
                    {errorText()}
                  </Text>
                )}
              </View>
            }
          />

          <View class="flex-row items-center justify-end gap-2 pt-1">
            {importSummary() || backupImported() ? (
              <Button
                onPress={() => props.onClose()}
                class="h-8 items-center justify-center rounded-full px-5"
                style={[{ backgroundColor: palette().brand }, pressTransitionStyle()]}
                hoverStyle={{ opacity: 0.92 }}
                activeStyle={pressActiveStyle(0.96)}
              >
                <Text class="text-[12.5px] font-semibold text-white">完成</Text>
              </Button>
            ) : (
              <>
                <Button
                  onPress={() => void requestClose()}
                  class="h-8 items-center justify-center rounded-full px-4"
                  style={[
                    {
                      backgroundColor: dark() ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)',
                    },
                    pressTransitionStyle(),
                  ]}
                  hoverStyle={subtleHoverStyle(dark())}
                  activeStyle={pressActiveStyle(0.96)}
                >
                  <Text
                    class="text-[12.5px] font-medium"
                    style={{ color: palette().textSecondary }}
                  >
                    取消
                  </Text>
                </Button>
                <Button
                  disabled={
                    submitting() || (currentMode() === 'import' && importText().trim().length === 0)
                  }
                  onPress={() => void handleSubmit()}
                  class="h-8 items-center justify-center rounded-full px-4 disabled:opacity-45"
                  style={[{ backgroundColor: palette().brand }, pressTransitionStyle()]}
                  hoverStyle={{ opacity: 0.92 }}
                  activeStyle={pressActiveStyle(0.96)}
                >
                  <Text class="text-[12.5px] font-semibold text-white">
                    {submitting()
                      ? '处理中…'
                      : isEditing()
                        ? '保存修改'
                        : currentMode() === 'manual'
                          ? '添加到列表'
                          : detectedImportKind() === 'backup'
                            ? '预览并导入备份'
                            : '导入配置'}
                  </Text>
                </Button>
              </>
            )}
          </View>
        </View>
      </View>
    </Dialog>
  );
}
