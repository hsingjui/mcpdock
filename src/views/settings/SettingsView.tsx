import type { AppSettings, GatewayStatus, ImportResult } from 'core';
import {
  Clipboard,
  colorScheme,
  createMotion,
  effect,
  Picker,
  platform,
  Scroll,
  signal,
  Text,
  View,
} from 'nsh';
import { AlertDialog, Button, Collapsible, Input, Tab, Tabs, TitleBar } from 'nsh/base';
import { Application, isAvailable as isDesktop } from 'nsh/desktop';

import {
  colorTransitionStyle,
  glassHoverStyle,
  inputFocusStyle,
  MOTION_DURATION,
  MOTION_SPRING,
  playErrorShake,
  pressActiveStyle,
  pressTransitionStyle,
  rowHoverStyle,
  segmentedIndicatorStyle,
  subtleHoverStyle,
} from '../../motion';
import { defaultBackupExportPath } from '../../state/dock';
import { previewBackupJson } from '../../state/importParser';
import { formatError, formatShortcut, generateSecureToken } from '../../state/types';
import { pureGlassStyle, semanticPalette } from '../../theme';
import { AnimatedChevron } from '../../ui/AnimatedChevron';
import { AppSwitch } from '../../ui/AppSwitch';
import { CopyIcon } from '../../ui/CopyIcon';
import { glassTooltip } from '../../ui/GlassTooltip';
import { Icon } from '../../ui/Icon';
import { SpinningIcon } from '../../ui/SpinningIcon';
import { createCopyState } from '../../ui/useCopyState';

export interface SettingsViewProps {
  settings: () => AppSettings;
  gateway: () => GatewayStatus;
  sidebarVisible: () => boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onToggleSidebar: () => void;
  onSaveSettings: (
    next: AppSettings,
    options?: { silent?: boolean; promptReconnectIfChanged?: boolean },
  ) => Promise<void>;
  onRestartGateway: () => Promise<void>;
  onAutoFixGatewayPort: () => Promise<void>;
  onExportBackup: (path: string) => Promise<string>;
  onImportBackupContent: (json: string) => Promise<ImportResult>;
  onNotify: (message: string) => void;
}

function msToSecText(ms: number): string {
  const sec = Math.max(1, Math.round(ms / 1000));
  return String(sec);
}

export function SettingsView(props: SettingsViewProps) {
  const portText = signal('3100');
  const gatewaySeparator = signal('__');
  const authEnabled = signal(false);
  const authToken = signal('');
  const proxyUrl = signal('');
  const requestTimeoutEnabled = signal(true);
  const requestTimeoutSecText = signal('60');
  const keepAliveEnabled = signal(false);
  const keepAliveIntervalSecText = signal('60');
  const theme = signal<'system' | 'light' | 'dark'>('system');
  const autoStartEnabled = signal(false);
  const autoStartSupported = signal(true);

  const dirty = signal(false);
  const saving = signal(false);
  const restarting = signal(false);
  const fixingPort = signal(false);
  const errorText = signal<string | null>(null);

  const exportPath = signal(defaultBackupExportPath());
  const customExportOpen = signal(false);
  const exporting = signal(false);
  const importing = signal(false);
  const backupResult = signal<ImportResult | null>(null);
  const backupError = signal<string | null>(null);
  const copyState = createCopyState(1400);
  const errorShake = createMotion();

  const setValidationError = (msg: string) => {
    errorText.set(msg);
    playErrorShake(errorShake);
  };

  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());

  const setDirty = (val: boolean) => {
    dirty.set(val);
    props.onDirtyChange?.(val);
  };

  let systemAutoStartSynced = false;

  const syncFormFromSettings = (s: AppSettings) => {
    portText.set(String(s.port));
    gatewaySeparator.set(s.gatewaySeparator);
    authEnabled.set(s.authEnabled);
    authToken.set(s.authToken);
    proxyUrl.set(s.proxyUrl);
    requestTimeoutEnabled.set(s.requestTimeoutEnabled);
    requestTimeoutSecText.set(msToSecText(s.requestTimeoutMs));
    keepAliveEnabled.set(s.keepAliveEnabled);
    keepAliveIntervalSecText.set(msToSecText(s.keepAliveIntervalMs));
    theme.set(s.theme === 'light' || s.theme === 'dark' ? s.theme : 'system');
    if (!systemAutoStartSynced) {
      autoStartEnabled.set(s.autoStartEnabled);
    }
    setDirty(false);
    errorText.set(null);
  };

  let initializedForm = false;
  effect(() => {
    const s = props.settings();
    if (!dirty() || !initializedForm) {
      syncFormFromSettings(s);
      initializedForm = true;
    } else {
      // 主题与开机自启是即时生效项，即便其它表单有草稿也同步它们
      theme.set(s.theme === 'light' || s.theme === 'dark' ? s.theme : 'system');
      if (!systemAutoStartSynced) {
        autoStartEnabled.set(s.autoStartEnabled);
      }
    }
  });

  // 启动时查询系统真实的开机自启状态
  if (isDesktop) {
    void Application.launchAtLogin()
      .then((enabled) => {
        systemAutoStartSynced = true;
        autoStartEnabled.set(enabled);
      })
      .catch(() => {
        autoStartSupported.set(false);
      });
  } else {
    autoStartSupported.set(false);
  }

  // 外观主题：零副作用偏好，点击立刻生效并持久化
  const handleSelectTheme = async (nextTheme: 'system' | 'light' | 'dark') => {
    theme.set(nextTheme);
    try {
      const current = props.settings();
      await props.onSaveSettings({ ...current, theme: nextTheme }, { silent: true });
    } catch (err) {
      errorText.set(`切换主题失败：${formatError(err)}`);
    }
  };

  const handleToggleAutoStart = async (next: boolean) => {
    if (!isDesktop) return;
    errorText.set(null);
    try {
      await Application.setLaunchAtLogin(next);
      autoStartEnabled.set(next);
      const current = props.settings();
      await props.onSaveSettings({ ...current, autoStartEnabled: next }, { silent: true });
      props.onNotify(next ? '已开启开机自启' : '已关闭开机自启');
    } catch (err) {
      errorText.set(`无法更改系统开机自启（开发环境或未打包应用可能不支持）：${formatError(err)}`);
    }
  };

  const handleSave = async () => {
    if (saving() || !dirty()) return;
    errorText.set(null);

    const port = Number(portText().trim());
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setValidationError('监听端口必须是 1 到 65535 之间的整数');
      return;
    }

    const requestTimeoutSec = Number(requestTimeoutSecText().trim());
    if (requestTimeoutEnabled() && (!Number.isFinite(requestTimeoutSec) || requestTimeoutSec < 1)) {
      setValidationError('请求超时时间必须至少为 1 秒');
      return;
    }

    const keepAliveIntervalSec = Number(keepAliveIntervalSecText().trim());
    if (
      keepAliveEnabled() &&
      (!Number.isFinite(keepAliveIntervalSec) || keepAliveIntervalSec < 1)
    ) {
      setValidationError('保活心跳间隔必须至少为 1 秒');
      return;
    }

    const sep = gatewaySeparator().trim();
    if (!sep) {
      setValidationError('工具名称分隔符不能为空');
      return;
    }

    if (authEnabled() && !authToken().trim()) {
      setValidationError('启用 Bearer 鉴权后必须填写访问令牌');
      return;
    }

    const trimmedProxy = proxyUrl().trim();
    if (trimmedProxy && !/^(https?|socks5h?):\/\/\S+/i.test(trimmedProxy)) {
      setValidationError('代理地址需包含协议前缀，例如 http://127.0.0.1:7890 或 socks5://...');
      return;
    }

    const base = props.settings();
    const requestTimeoutMs =
      Number.isFinite(requestTimeoutSec) && requestTimeoutSec >= 1
        ? Math.round(requestTimeoutSec * 1000)
        : base.requestTimeoutMs;
    const keepAliveIntervalMs =
      Number.isFinite(keepAliveIntervalSec) && keepAliveIntervalSec >= 1
        ? Math.round(keepAliveIntervalSec * 1000)
        : base.keepAliveIntervalMs;

    const next: AppSettings = {
      ...base,
      port,
      gatewaySeparator: sep,
      authEnabled: authEnabled(),
      authToken: authToken().trim(),
      proxyUrl: proxyUrl().trim(),
      requestTimeoutEnabled: requestTimeoutEnabled(),
      requestTimeoutMs,
      keepAliveEnabled: keepAliveEnabled(),
      keepAliveIntervalMs,
      theme: theme(),
      autoStartEnabled: autoStartEnabled(),
    };

    const upstreamChanged =
      base.proxyUrl !== next.proxyUrl ||
      base.keepAliveEnabled !== next.keepAliveEnabled ||
      base.keepAliveIntervalMs !== next.keepAliveIntervalMs;

    saving.set(true);
    try {
      await props.onSaveSettings(next, { promptReconnectIfChanged: upstreamChanged });
      setDirty(false);
    } catch (err) {
      errorText.set(formatError(err));
    } finally {
      saving.set(false);
    }
  };

  const handleRestartGateway = async () => {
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
      portText.set(String(props.settings().port));
    } finally {
      fixingPort.set(false);
    }
  };

  const handleExport = async () => {
    if (exporting()) return;
    backupError.set(null);
    exporting.set(true);
    try {
      const savedTo = await props.onExportBackup(exportPath());
      exportPath.set(savedTo);
      props.onNotify(`完整备份已导出至 ${savedTo}`);
    } catch (err) {
      backupError.set(`导出失败：${formatError(err)}`);
    } finally {
      exporting.set(false);
    }
  };

  const handlePickImport = async () => {
    if (importing()) return;
    backupError.set(null);
    backupResult.set(null);
    try {
      const picked = await Picker.pickFiles({
        multiple: false,
        filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
      });
      if (picked.length === 0) return;
      const item = picked[0];
      if (!item.file) {
        backupError.set(`无法读取文件 ${item.name}（文件过大或不可读）`);
        return;
      }
      const text = await item.file.text();

      // 导入前先解析并二次确认，明确说明覆盖设置与启动外部 STDIO 进程的风险
      const preview = previewBackupJson(text);
      const description = [
        `文件「${item.name}」包含 ${preview.serverCount} 个服务、${preview.groupCount} 个分组（同名项自动跳过）。`,
        preview.hasSettings ? '• 该备份包含应用设置，导入将覆盖当前端口、鉴权与代理设置。' : null,
        preview.enabledStdioCommands.length > 0
          ? `• 导入后将自动运行 ${preview.enabledStdioCommands.length} 个本地 STDIO 命令：${preview.enabledStdioCommands.slice(0, 3).join('、')}${preview.enabledStdioCommands.length > 3 ? ' 等' : ''}。`
          : null,
      ]
        .filter(Boolean)
        .join('\n');

      const res = await AlertDialog.show({
        title: '确认导入完整备份？',
        description,
        actions: [
          { id: 'cancel', label: '取消', role: 'cancel' },
          { id: 'confirm', label: '确认导入', role: 'default' },
        ],
      });
      if (res.action !== 'confirm') return;

      importing.set(true);
      const result = await props.onImportBackupContent(text);
      backupResult.set(result);
      props.onNotify(
        `导入完成：新增 ${result.servers.imported} 个服务，${result.groups.imported} 个分组`,
      );
    } catch (err) {
      backupError.set(`导入失败：${formatError(err)}`);
    } finally {
      importing.set(false);
    }
  };

  const inputBoxStyle = () => ({
    backgroundColor: dark() ? 'rgba(0,0,0,0.26)' : 'rgba(255,255,255,0.85)',
    borderWidth: 1,
    borderColor: palette().hairline,
  });

  const separatorPreview = () => `github${gatewaySeparator().trim() || '__'}create_issue`;

  return (
    <View class="relative flex-1 overflow-hidden" style={{ backgroundColor: palette().canvasBg }}>
      <Scroll class="absolute inset-0" contentClass="pt-[68px] pb-12 px-9 items-center grow">
        <View class="w-full max-w-[700px] flex-col gap-6">
          {/* 网关绑定异常提示：提供自动换用空闲端口一键修复 */}
          <Collapsible
            open={Boolean(props.gateway().error)}
            reveal
            revealSpring={MOTION_SPRING.disclosure}
            content={
              props.gateway().error ? (
                <View
                  class="flex-col gap-2.5 rounded-[14px] p-4"
                  style={{ backgroundColor: palette().statusErrorBg }}
                >
                  <View class="flex-row items-center justify-between gap-2">
                    <View class="flex-row items-center gap-2">
                      <Icon name="alert" size={15.5} color={palette().statusErrorDot} />
                      <Text
                        class="text-[13.5px] font-semibold"
                        style={{ color: palette().statusErrorText }}
                      >
                        本地网关未能监听端口 {props.settings().port}
                      </Text>
                    </View>
                    <View class="flex-row items-center gap-1.5">
                      <Button
                        disabled={fixingPort()}
                        onPress={() => void handleAutoFixPort()}
                        class="h-[30px] flex-row items-center gap-1.5 rounded-full px-3.5 disabled:opacity-45"
                        style={[{ backgroundColor: palette().brand }, pressTransitionStyle()]}
                        hoverStyle={{ opacity: 0.92 }}
                        activeStyle={pressActiveStyle(0.95)}
                      >
                        <Text class="text-[12px] font-semibold text-white">
                          {fixingPort() ? '切换中…' : '自动换用空闲端口'}
                        </Text>
                      </Button>
                      <Button
                        disabled={restarting()}
                        onPress={() => void handleRestartGateway()}
                        class="h-[30px] flex-row items-center gap-1.5 rounded-full px-3 disabled:opacity-45"
                        style={[pureGlassStyle(), pressTransitionStyle()]}
                        hoverStyle={glassHoverStyle(dark())}
                        activeStyle={pressActiveStyle(0.95)}
                      >
                        <SpinningIcon
                          name="refresh"
                          spinning={restarting()}
                          size={12.5}
                          color={palette().iconPrimary}
                        />
                        <Text
                          class="text-[12px] font-medium"
                          style={{ color: palette().textPrimary }}
                        >
                          {restarting() ? '重启中…' : '重试'}
                        </Text>
                      </Button>
                    </View>
                  </View>
                  <View selectable>
                    <Text
                      class="text-[12px] leading-5"
                      style={{
                        color: palette().statusErrorText,
                        fontFamily: 'SF Mono, Menlo, monospace',
                      }}
                    >
                      {props.gateway().error}
                    </Text>
                  </View>
                </View>
              ) : (
                <View />
              )
            }
          />

          <Collapsible
            open={Boolean(errorText())}
            reveal
            revealSpring={MOTION_SPRING.disclosure}
            content={
              <View style={errorShake.style}>
                {errorText() && (
                  <View
                    class="rounded-[12px] px-4 py-3"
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

          {/* 分组 1：网关与鉴权 */}
          <View class="flex-col gap-2">
            <Text class="px-1 text-[12px] font-semibold" style={{ color: palette().textTertiary }}>
              本地网关与鉴权
            </Text>
            <View
              class="flex-col rounded-[16px] p-4 gap-4"
              style={{ backgroundColor: palette().groupedSurface }}
            >
              <View class="flex-row items-center justify-between gap-4">
                <View class="min-w-0 flex-1 flex-col gap-0.5">
                  <Text class="text-[13.5px] font-medium" style={{ color: palette().textPrimary }}>
                    监听端口
                  </Text>
                  <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                    网关暴露{' '}
                    <Text
                      style={{
                        color: palette().textSecondary,
                        fontFamily: 'SF Mono, Menlo, monospace',
                      }}
                    >
                      http://localhost:{portText().trim() || '...'}/mcp
                    </Text>{' '}
                    及各分组端点
                  </Text>
                </View>
                <View
                  class="h-9 w-[124px] justify-center rounded-xl px-3"
                  style={[inputBoxStyle(), colorTransitionStyle(MOTION_DURATION.fast)]}
                  focusWithinStyle={inputFocusStyle(dark())}
                >
                  <Input
                    autoCorrect={false}
                    autoCapitalize="none"
                    value={portText()}
                    onChange={(e) => {
                      portText.set(e.value);
                      setDirty(true);
                    }}
                    placeholder="3100"
                    class="text-[13px] text-foreground"
                    style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                  />
                </View>
              </View>

              <View class="h-[1px]" style={{ backgroundColor: palette().hairline }} />

              <View class="flex-row items-center justify-between gap-4">
                <View class="min-w-0 flex-1 flex-col gap-0.5">
                  <Text class="text-[13.5px] font-medium" style={{ color: palette().textPrimary }}>
                    工具名称分隔符
                  </Text>
                  <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                    客户端看到的工具名示例：
                    <Text
                      style={{
                        color: palette().textSecondary,
                        fontFamily: 'SF Mono, Menlo, monospace',
                      }}
                    >
                      {separatorPreview()}
                    </Text>
                  </Text>
                </View>
                <View
                  class="h-9 w-[124px] justify-center rounded-xl px-3"
                  style={[inputBoxStyle(), colorTransitionStyle(MOTION_DURATION.fast)]}
                  focusWithinStyle={inputFocusStyle(dark())}
                >
                  <Input
                    autoCorrect={false}
                    autoCapitalize="none"
                    value={gatewaySeparator()}
                    onChange={(e) => {
                      gatewaySeparator.set(e.value);
                      setDirty(true);
                    }}
                    placeholder="__"
                    class="text-[13px] text-foreground"
                    style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                  />
                </View>
              </View>

              <View class="h-[1px]" style={{ backgroundColor: palette().hairline }} />

              <View class="flex-col">
                <View class="flex-row items-center justify-between gap-4">
                  <View class="min-w-0 flex-1 flex-col gap-0.5">
                    <Text
                      class="text-[13.5px] font-medium"
                      style={{ color: palette().textPrimary }}
                    >
                      启用 Bearer Token 鉴权
                    </Text>
                    <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                      网关监听本机与局域网接口；允许其他设备访问时建议开启鉴权（保存后实时生效）
                    </Text>
                  </View>
                  <AppSwitch
                    checked={authEnabled()}
                    accessibilityLabel="启用 Bearer Token 鉴权"
                    onChange={(checked) => {
                      authEnabled.set(checked);
                      if (checked && !authToken().trim()) {
                        authToken.set(generateSecureToken());
                      }
                      setDirty(true);
                    }}
                  />
                </View>

                <Collapsible
                  open={authEnabled()}
                  reveal
                  revealSpring={MOTION_SPRING.disclosure}
                  content={
                    <View class="flex-row items-center gap-2 pt-3">
                      <View
                        class="h-9 min-w-0 flex-1 justify-center rounded-xl px-3"
                        style={[inputBoxStyle(), colorTransitionStyle(MOTION_DURATION.fast)]}
                        focusWithinStyle={inputFocusStyle(dark())}
                      >
                        <Input
                          autoCorrect={false}
                          autoCapitalize="none"
                          value={authToken()}
                          onChange={(e) => {
                            authToken.set(e.value);
                            setDirty(true);
                          }}
                          placeholder="输入 Bearer Token…"
                          class="text-[12.5px] text-foreground"
                          style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                        />
                      </View>
                      <Button
                        onPress={() => {
                          authToken.set(generateSecureToken());
                          setDirty(true);
                        }}
                        class="h-9 items-center justify-center rounded-xl px-3"
                        style={[
                          {
                            backgroundColor: dark()
                              ? 'rgba(255,255,255,0.08)'
                              : 'rgba(0,0,0,0.055)',
                          },
                          pressTransitionStyle(),
                        ]}
                        hoverStyle={subtleHoverStyle(dark())}
                        activeStyle={pressActiveStyle(0.95)}
                      >
                        <Text
                          class="text-[12px] font-medium"
                          style={{ color: palette().textPrimary }}
                        >
                          重新生成
                        </Text>
                      </Button>
                      <Button
                        accessibilityLabel="复制 Bearer Token"
                        tooltip={glassTooltip('复制 Bearer Token', 'top')}
                        onPress={() => {
                          if (!authToken().trim()) return;
                          void Clipboard.writeText(authToken().trim());
                          copyState.markCopied('token');
                          props.onNotify('已复制 Bearer Token');
                        }}
                        class="h-9 w-9 items-center justify-center rounded-xl"
                        style={[
                          {
                            backgroundColor: dark()
                              ? 'rgba(255,255,255,0.08)'
                              : 'rgba(0,0,0,0.055)',
                          },
                          pressTransitionStyle(),
                        ]}
                        hoverStyle={subtleHoverStyle(dark())}
                        activeStyle={pressActiveStyle(0.92)}
                      >
                        <CopyIcon
                          copied={copyState.isCopied('token')}
                          size={14}
                          color={palette().iconSecondary}
                        />
                      </Button>
                    </View>
                  }
                />
              </View>
            </View>
          </View>

          {/* 分组 2：网络、超时与保活（单位统一为秒） */}
          <View class="flex-col gap-2">
            <Text class="px-1 text-[12px] font-semibold" style={{ color: palette().textTertiary }}>
              上游连接与网络
            </Text>
            <View
              class="flex-col rounded-[16px] p-4 gap-4"
              style={{ backgroundColor: palette().groupedSurface }}
            >
              <View class="flex-col gap-1.5">
                <Text class="text-[13.5px] font-medium" style={{ color: palette().textPrimary }}>
                  HTTP 代理地址（可选）
                </Text>
                <View
                  class="h-9 justify-center rounded-xl px-3"
                  style={[inputBoxStyle(), colorTransitionStyle(MOTION_DURATION.fast)]}
                  focusWithinStyle={inputFocusStyle(dark())}
                >
                  <Input
                    autoCorrect={false}
                    autoCapitalize="none"
                    value={proxyUrl()}
                    onChange={(e) => {
                      proxyUrl.set(e.value);
                      setDirty(true);
                    }}
                    placeholder="留空自动沿用系统代理，例如 http://127.0.0.1:7890"
                    class="text-[12.5px] text-foreground"
                    style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                  />
                </View>
              </View>

              <View class="h-[1px]" style={{ backgroundColor: palette().hairline }} />

              <View class="flex-row items-center justify-between gap-4">
                <View class="min-w-0 flex-1 flex-col gap-0.5">
                  <Text class="text-[13.5px] font-medium" style={{ color: palette().textPrimary }}>
                    请求超时时间
                  </Text>
                  <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                    限制上游握手、能力发现与单次工具调用的最长等待时间
                  </Text>
                </View>
                <View class="flex-row items-center gap-3">
                  {requestTimeoutEnabled() && (
                    <View
                      class="h-8 w-[88px] flex-row items-center gap-1 rounded-lg px-2.5"
                      style={[inputBoxStyle(), colorTransitionStyle(MOTION_DURATION.fast)]}
                      focusWithinStyle={inputFocusStyle(dark())}
                    >
                      <Input
                        autoCorrect={false}
                        autoCapitalize="none"
                        value={requestTimeoutSecText()}
                        onChange={(e) => {
                          requestTimeoutSecText.set(e.value);
                          setDirty(true);
                        }}
                        class="min-w-0 flex-1 text-[12.5px] text-foreground"
                        style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                      />
                      <Text class="text-[11.5px]" style={{ color: palette().textTertiary }}>
                        秒
                      </Text>
                    </View>
                  )}
                  <AppSwitch
                    checked={requestTimeoutEnabled()}
                    accessibilityLabel="启用请求超时控制"
                    onChange={(checked) => {
                      requestTimeoutEnabled.set(checked);
                      setDirty(true);
                    }}
                  />
                </View>
              </View>

              <View class="h-[1px]" style={{ backgroundColor: palette().hairline }} />

              <View class="flex-row items-center justify-between gap-4">
                <View class="min-w-0 flex-1 flex-col gap-0.5">
                  <Text class="text-[13.5px] font-medium" style={{ color: palette().textPrimary }}>
                    连接保活心跳
                  </Text>
                  <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                    定期向上游发送心跳，减少远程 HTTP 长连接静默断连
                  </Text>
                </View>
                <View class="flex-row items-center gap-3">
                  {keepAliveEnabled() && (
                    <View
                      class="h-8 w-[88px] flex-row items-center gap-1 rounded-lg px-2.5"
                      style={[inputBoxStyle(), colorTransitionStyle(MOTION_DURATION.fast)]}
                      focusWithinStyle={inputFocusStyle(dark())}
                    >
                      <Input
                        autoCorrect={false}
                        autoCapitalize="none"
                        value={keepAliveIntervalSecText()}
                        onChange={(e) => {
                          keepAliveIntervalSecText.set(e.value);
                          setDirty(true);
                        }}
                        class="min-w-0 flex-1 text-[12.5px] text-foreground"
                        style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                      />
                      <Text class="text-[11.5px]" style={{ color: palette().textTertiary }}>
                        秒
                      </Text>
                    </View>
                  )}
                  <AppSwitch
                    checked={keepAliveEnabled()}
                    accessibilityLabel="启用连接保活心跳"
                    onChange={(checked) => {
                      keepAliveEnabled.set(checked);
                      setDirty(true);
                    }}
                  />
                </View>
              </View>
            </View>
          </View>

          {/* 分组 3：外观与系统集成（即时生效，无需手动保存） */}
          <View class="flex-col gap-2">
            <Text class="px-1 text-[12px] font-semibold" style={{ color: palette().textTertiary }}>
              外观与启动（即时生效）
            </Text>
            <View
              class="flex-col rounded-[16px] p-4 gap-4"
              style={{ backgroundColor: palette().groupedSurface }}
            >
              <View class="flex-row items-center justify-between gap-4">
                <View class="flex-col gap-0.5">
                  <Text class="text-[13.5px] font-medium" style={{ color: palette().textPrimary }}>
                    外观主题
                  </Text>
                  <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                    点击即刻切换并自动保存
                  </Text>
                </View>

                <Tabs
                  orientation="horizontal"
                  accessibilityLabel="外观主题"
                  class="flex-row items-center gap-1 rounded-full p-1"
                  style={{
                    backgroundColor: dark() ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
                  }}
                  indicatorClass="inset-y-[4px] rounded-full"
                  indicatorStyle={segmentedIndicatorStyle(dark())}
                >
                  {(
                    [
                      { key: 'system', label: '跟随系统' },
                      { key: 'light', label: '浅色' },
                      { key: 'dark', label: '深色' },
                    ] as const
                  ).map((item) => {
                    const active = () => theme() === item.key;
                    return (
                      <Tab
                        selected={active()}
                        onPress={() => void handleSelectTheme(item.key)}
                        class="h-7 items-center justify-center rounded-full px-3"
                        hoverStyle={active() ? undefined : rowHoverStyle(dark())}
                      >
                        <Text
                          class="text-[12px]"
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
              </View>

              <View class="h-[1px]" style={{ backgroundColor: palette().hairline }} />

              <View class="flex-row items-center justify-between gap-4">
                <View class="min-w-0 flex-1 flex-col gap-0.5">
                  <Text class="text-[13.5px] font-medium" style={{ color: palette().textPrimary }}>
                    登录系统时自动启动
                  </Text>
                  <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                    {autoStartSupported()
                      ? '与系统登录项实时同步'
                      : '当前开发模式不支持注册系统登录项'}
                  </Text>
                </View>
                <AppSwitch
                  disabled={!autoStartSupported()}
                  checked={autoStartEnabled()}
                  accessibilityLabel="登录系统时自动启动"
                  onChange={(checked) => void handleToggleAutoStart(checked)}
                />
              </View>
            </View>
          </View>

          {/* 分组 4：数据备份与恢复（收起低频路径框，导入前二次确认） */}
          <View class="flex-col gap-2">
            <Text class="px-1 text-[12px] font-semibold" style={{ color: palette().textTertiary }}>
              完整数据备份 (JSON)
            </Text>
            <View
              class="flex-col rounded-[16px] p-4 gap-4"
              style={{ backgroundColor: palette().groupedSurface }}
            >
              <View class="flex-col gap-2.5">
                <View class="flex-row items-center justify-between gap-4">
                  <View class="min-w-0 flex-1 flex-col gap-0.5">
                    <Text
                      class="text-[13.5px] font-medium"
                      style={{ color: palette().textPrimary }}
                    >
                      导出完整备份
                    </Text>
                    <Text class="text-[12px] leading-5" style={{ color: palette().textTertiary }}>
                      包含服务、分组与应用设置（含密钥与 Token，请妥善保管）。默认导出至下载目录。
                    </Text>
                  </View>
                  <Button
                    disabled={exporting()}
                    onPress={() => void handleExport()}
                    class="h-9 shrink-0 flex-row items-center gap-1.5 rounded-xl px-3.5 disabled:opacity-45"
                    style={[pureGlassStyle(), pressTransitionStyle()]}
                    hoverStyle={glassHoverStyle(dark())}
                    activeStyle={pressActiveStyle(0.95)}
                  >
                    <Icon name="upload" size={14} color={palette().iconPrimary} />
                    <Text
                      class="text-[12.5px] font-medium"
                      style={{ color: palette().textPrimary }}
                    >
                      {exporting() ? '导出中…' : '导出备份'}
                    </Text>
                  </Button>
                </View>

                <Button
                  onPress={() => customExportOpen.update((v) => !v)}
                  class="flex-row items-center gap-1 self-start py-0.5"
                >
                  <AnimatedChevron
                    open={customExportOpen()}
                    size={12.5}
                    color={palette().textTertiary}
                  />
                  <Text class="text-[11.5px]" style={{ color: palette().textTertiary }}>
                    自定义导出位置
                  </Text>
                </Button>

                <Collapsible
                  open={customExportOpen()}
                  reveal
                  revealSpring={MOTION_SPRING.disclosure}
                  content={
                    <View class="pt-1">
                      <View
                        class="h-9 justify-center rounded-xl px-3"
                        style={[inputBoxStyle(), colorTransitionStyle(MOTION_DURATION.fast)]}
                        focusWithinStyle={inputFocusStyle(dark())}
                      >
                        <Input
                          autoCorrect={false}
                          autoCapitalize="none"
                          value={exportPath()}
                          onChange={(e) => exportPath.set(e.value)}
                          placeholder="/path/to/mcpdock-backup.json"
                          class="text-[12px] text-foreground"
                          style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                        />
                      </View>
                    </View>
                  }
                />
              </View>

              <View class="h-[1px]" style={{ backgroundColor: palette().hairline }} />

              <View class="flex-col gap-2.5">
                <View class="flex-row items-center justify-between gap-4">
                  <View class="min-w-0 flex-1 flex-col gap-0.5">
                    <Text
                      class="text-[13.5px] font-medium"
                      style={{ color: palette().textPrimary }}
                    >
                      恢复完整备份
                    </Text>
                    <Text class="text-[12px] leading-5" style={{ color: palette().textTertiary }}>
                      选择备份文件后会先展示变更预览与风险说明，确认后才会写入。
                    </Text>
                  </View>
                  <Button
                    disabled={importing()}
                    onPress={() => void handlePickImport()}
                    class="h-9 shrink-0 flex-row items-center gap-1.5 rounded-xl px-3.5 disabled:opacity-45"
                    style={[pureGlassStyle(), pressTransitionStyle()]}
                    hoverStyle={glassHoverStyle(dark())}
                    activeStyle={pressActiveStyle(0.95)}
                  >
                    <Icon name="download" size={14} color={palette().iconPrimary} />
                    <Text
                      class="text-[12.5px] font-medium"
                      style={{ color: palette().textPrimary }}
                    >
                      {importing() ? '导入中…' : '选择备份文件…'}
                    </Text>
                  </Button>
                </View>

                <Collapsible
                  open={Boolean(backupResult())}
                  reveal
                  revealSpring={MOTION_SPRING.disclosure}
                  content={(() => {
                    const res = backupResult();
                    if (!res) return <View />;
                    return (
                      <View class="rounded-xl p-3" style={{ backgroundColor: palette().brandSoft }}>
                        <Text class="text-[12px] leading-5" style={{ color: palette().brandText }}>
                          服务：导入 {res.servers.imported} 个 / 跳过 {res.servers.skipped} 个 ·
                          分组：导入 {res.groups.imported} 个 / 跳过 {res.groups.skipped} 个
                          {res.settingsUpdated ? ' · 应用设置已更新' : ''}
                        </Text>
                      </View>
                    );
                  })()}
                />

                <Collapsible
                  open={Boolean(backupError())}
                  reveal
                  revealSpring={MOTION_SPRING.disclosure}
                  content={
                    backupError() ? (
                      <Text class="text-[12px]" style={{ color: palette().statusErrorText }}>
                        {backupError()}
                      </Text>
                    ) : (
                      <View />
                    )
                  }
                />
              </View>
            </View>
          </View>
        </View>
      </Scroll>

      {/* 顶部悬浮 Liquid Glass 工具栏 */}
      <View class="absolute top-0 left-0 right-0" style={{ pointerEvents: 'box-none' }}>
        <TitleBar
          class="h-[56px] w-full flex-row items-center justify-between gap-3 px-4"
          style={
            platform.os === 'macos' && !props.sidebarVisible() ? { paddingLeft: 84 } : undefined
          }
        >
          <View class="flex-row items-center gap-2.5">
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
            <Text class="text-[15.5px] font-semibold" style={{ color: palette().textPrimary }}>
              偏好设置
            </Text>
            {dirty() && (
              <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                · 有未保存修改
              </Text>
            )}
          </View>

          <View class="flex-row items-center gap-2">
            {dirty() && (
              <Button
                onPress={() => syncFormFromSettings(props.settings())}
                class="h-[34px] items-center justify-center rounded-full px-3.5"
                style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
                hoverStyle={glassHoverStyle(dark())}
                activeStyle={pressActiveStyle(0.95)}
              >
                <Text class="text-[13px] font-medium" style={{ color: palette().textSecondary }}>
                  还原
                </Text>
              </Button>
            )}
            <Button
              disabled={saving() || !dirty()}
              onPress={() => void handleSave()}
              class="h-[34px] flex-row items-center gap-1.5 rounded-full px-4 disabled:opacity-40"
              style={[{ backgroundColor: palette().brand }, pressTransitionStyle()]}
              hoverStyle={{ opacity: 0.92 }}
              activeStyle={pressActiveStyle(0.95)}
            >
              <Icon name="check" size={14} color="#ffffff" />
              <Text class="text-[13px] font-semibold text-white">
                {saving() ? '保存中…' : '保存设置'}
              </Text>
            </Button>
          </View>
        </TitleBar>
      </View>
    </View>
  );
}
