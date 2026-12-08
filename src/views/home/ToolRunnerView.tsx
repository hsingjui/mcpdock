import type { CallToolResult } from 'core';
import { Clipboard, colorScheme, createMotion, effect, Scroll, signal, Text, View } from 'nsh';
import { Button, Collapsible, Input, Tab, Tabs, TitleBar } from 'nsh/base';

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
} from '../../motion';
import {
  formatError,
  formatShortcut,
  type ParsedTool,
  type ServerView,
  type ToolParam,
} from '../../state/types';
import { pureGlassStyle, semanticPalette } from '../../theme';
import { CopyIcon } from '../../ui/CopyIcon';
import { glassTooltip } from '../../ui/GlassTooltip';
import { Icon } from '../../ui/Icon';
import { SpinningIcon } from '../../ui/SpinningIcon';
import { StageReveal } from '../../ui/StageReveal';
import { StatusDot, statusLabel } from '../../ui/StatusDot';
import { createCopyState } from '../../ui/useCopyState';

export interface ToolRunnerViewProps {
  server: () => ServerView;
  tool: () => ParsedTool;
  busy: () => boolean;
  onConnectServer: (serverId: number) => void;
  onBack: () => void;
  onCallTool: (
    serverId: number,
    toolName: string,
    args: Record<string, unknown>,
  ) => Promise<CallToolResult>;
  onNotify: (message: string) => void;
}

type InputMode = 'form' | 'json';

interface CachedToolDraft {
  inputMode: InputMode;
  formValues: Record<string, unknown>;
  rawJson: string;
  resultData: {
    output: string;
    isError: boolean;
    elapsedMs: number;
  } | null;
}

// 记住同一工具在会话内的参数草稿与上次输出，点「返回」再进来不丢失
const draftCache = new Map<string, CachedToolDraft>();

function initFormValues(params: ToolParam[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of params) {
    if (p.defaultValue !== undefined) {
      if (p.type === 'object' || p.type === 'array') {
        out[p.name] = JSON.stringify(p.defaultValue, null, 2);
      } else if (p.type === 'boolean') {
        out[p.name] = Boolean(p.defaultValue);
      } else {
        out[p.name] = String(p.defaultValue);
      }
    } else if (p.type === 'boolean') {
      out[p.name] = undefined;
    } else {
      out[p.name] = '';
    }
  }
  return out;
}

function formatCallToolOutput(result: CallToolResult): string {
  if (!Array.isArray(result.content) || result.content.length === 0) {
    return JSON.stringify(result, null, 2);
  }
  const allText = result.content.every(
    (item) =>
      item &&
      typeof item === 'object' &&
      (item as Record<string, unknown>).type === 'text' &&
      typeof (item as Record<string, unknown>).text === 'string',
  );
  if (allText) {
    const joined = result.content
      .map((item) => String((item as Record<string, unknown>).text))
      .join('\n\n');
    try {
      const parsed: unknown = JSON.parse(joined);
      return JSON.stringify(parsed, null, 2);
    } catch {
      return joined;
    }
  }
  return JSON.stringify(result.content, null, 2);
}

export function ToolRunnerView(props: ToolRunnerViewProps) {
  const inputMode = signal<InputMode>('form');
  const formValues = signal<Record<string, unknown>>({});
  const rawJson = signal('{}');
  const running = signal(false);
  const validationError = signal<string | null>(null);
  const executionError = signal<string | null>(null);
  const resultData = signal<{
    output: string;
    isError: boolean;
    elapsedMs: number;
  } | null>(null);
  const copyState = createCopyState(1400);
  const errorShake = createMotion();

  let activeRunToken = 0;
  let lastToolKey = '';

  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());

  const cacheKey = () => `${props.server().id}:${props.tool().name}`;
  const hasParams = () => props.tool().params.length > 0;

  const saveDraftToCache = () => {
    const key = cacheKey();
    draftCache.set(key, {
      inputMode: inputMode(),
      formValues: { ...formValues() },
      rawJson: rawJson(),
      resultData: resultData(),
    });
  };

  // 切换工具时从缓存恢复草稿或初始化
  effect(() => {
    const tool = props.tool();
    const key = `${props.server().id}:${tool.name}`;
    if (key === lastToolKey) return;
    lastToolKey = key;
    activeRunToken += 1;
    running.set(false);
    validationError.set(null);
    executionError.set(null);

    const cached = draftCache.get(key);
    if (cached) {
      inputMode.set(tool.params.length > 0 ? cached.inputMode : 'form');
      formValues.set({ ...cached.formValues });
      rawJson.set(cached.rawJson);
      resultData.set(cached.resultData);
    } else {
      inputMode.set('form');
      formValues.set(initFormValues(tool.params));
      rawJson.set('{}');
      resultData.set(null);
    }
  });

  const setField = (name: string, val: unknown) => {
    formValues.update((prev) => ({ ...prev, [name]: val }));
    saveDraftToCache();
  };

  const buildArgumentsFromForm = (): Record<string, unknown> => {
    const tool = props.tool();
    const values = formValues();
    const args: Record<string, unknown> = {};

    for (const param of tool.params) {
      const raw = values[param.name];

      if (param.type === 'boolean') {
        if (typeof raw === 'boolean') {
          args[param.name] = raw;
        } else if (param.required) {
          throw new Error(`请选择必填布尔参数「${param.name}」`);
        }
        continue;
      }

      const strVal = typeof raw === 'string' ? raw : raw == null ? '' : String(raw);
      const trimmed = strVal.trim();

      if (trimmed === '') {
        if (param.required) {
          throw new Error(`请填写必填参数「${param.name}」`);
        }
        continue;
      }

      if (param.type === 'number' || param.type === 'integer') {
        const num = Number(trimmed);
        if (Number.isNaN(num)) {
          throw new Error(`参数「${param.name}」必须是有效数字`);
        }
        if (param.type === 'integer' && !Number.isInteger(num)) {
          throw new Error(`参数「${param.name}」必须是整数`);
        }
        args[param.name] = num;
        continue;
      }

      if (param.type === 'object' || param.type === 'array') {
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          throw new Error(`参数「${param.name}」不是合法的 JSON`);
        }
        if (param.type === 'array' && !Array.isArray(parsed)) {
          throw new Error(`参数「${param.name}」必须是 JSON 数组`);
        }
        if (
          param.type === 'object' &&
          (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        ) {
          throw new Error(`参数「${param.name}」必须是 JSON 对象`);
        }
        args[param.name] = parsed;
        continue;
      }

      if (param.type === 'enum' && param.enumValues) {
        const idx = param.enumValues.indexOf(strVal);
        if (idx >= 0 && param.enumRawValues && idx < param.enumRawValues.length) {
          args[param.name] = param.enumRawValues[idx];
        } else {
          args[param.name] = strVal;
        }
        continue;
      }

      args[param.name] = strVal;
    }

    return args;
  };

  const buildArgumentsFromJson = (): Record<string, unknown> => {
    const trimmed = rawJson().trim();
    if (!trimmed) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('JSON 参数格式无效，请检查语法');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('工具参数根节点必须是 JSON 对象（例如 {"key": "value"}）');
    }
    return parsed as Record<string, unknown>;
  };

  const switchMode = (next: InputMode) => {
    if (next === inputMode()) return;
    validationError.set(null);
    if (next === 'json') {
      try {
        const currentArgs = buildArgumentsFromForm();
        rawJson.set(JSON.stringify(currentArgs, null, 2));
      } catch {
        const partial: Record<string, unknown> = {};
        const values = formValues();
        for (const param of props.tool().params) {
          const raw = values[param.name];
          if (raw === '' || raw === undefined) continue;
          if (param.type === 'boolean') {
            if (typeof raw === 'boolean') partial[param.name] = raw;
            continue;
          }
          const strVal = typeof raw === 'string' ? raw : String(raw);
          const trimmed = strVal.trim();
          if (!trimmed) continue;
          if (param.type === 'number' || param.type === 'integer') {
            const num = Number(trimmed);
            partial[param.name] = Number.isNaN(num) ? strVal : num;
          } else if (param.type === 'object' || param.type === 'array') {
            try {
              partial[param.name] = JSON.parse(trimmed);
            } catch {
              partial[param.name] = strVal;
            }
          } else if (param.type === 'enum' && param.enumValues && param.enumRawValues) {
            const idx = param.enumValues.indexOf(strVal);
            partial[param.name] = idx >= 0 ? param.enumRawValues[idx] : strVal;
          } else {
            partial[param.name] = strVal;
          }
        }
        rawJson.set(JSON.stringify(partial, null, 2));
      }
    } else {
      try {
        const parsed = buildArgumentsFromJson();
        const nextValues = initFormValues(props.tool().params);
        for (const param of props.tool().params) {
          if (param.name in parsed) {
            const val = parsed[param.name];
            if (param.type === 'object' || param.type === 'array') {
              nextValues[param.name] = JSON.stringify(val, null, 2);
            } else if (param.type === 'boolean') {
              nextValues[param.name] = Boolean(val);
            } else {
              nextValues[param.name] = val == null ? '' : String(val);
            }
          }
        }
        formValues.set(nextValues);
      } catch {
        // 保留原表单值
      }
    }
    inputMode.set(next);
    saveDraftToCache();
  };

  const handleResetParams = () => {
    formValues.set(initFormValues(props.tool().params));
    rawJson.set('{}');
    validationError.set(null);
    saveDraftToCache();
  };

  const handleCancelRun = () => {
    activeRunToken += 1;
    running.set(false);
    props.onNotify('已停止等待本次调用结果');
  };

  const handleExecute = async () => {
    if (running()) {
      handleCancelRun();
      return;
    }
    validationError.set(null);
    executionError.set(null);

    let args: Record<string, unknown> = {};
    if (hasParams()) {
      try {
        args = inputMode() === 'form' ? buildArgumentsFromForm() : buildArgumentsFromJson();
      } catch (err) {
        validationError.set(formatError(err));
        playErrorShake(errorShake);
        return;
      }
    }

    const token = ++activeRunToken;
    running.set(true);
    const start = Date.now();
    try {
      const res = await props.onCallTool(props.server().id, props.tool().name, args);
      if (token !== activeRunToken) return;
      const elapsedMs = Date.now() - start;
      resultData.set({
        output: formatCallToolOutput(res),
        isError: res.isError === true,
        elapsedMs,
      });
      saveDraftToCache();
      if (res.isError) {
        props.onNotify(`${props.tool().name} 返回了错误结果`);
      }
    } catch (err) {
      if (token !== activeRunToken) return;
      executionError.set(formatError(err));
    } finally {
      if (token === activeRunToken) {
        running.set(false);
      }
    }
  };

  const handleCopyResult = () => {
    const res = resultData();
    if (!res) return;
    void Clipboard.writeText(res.output);
    copyState.markCopied('result');
    props.onNotify('已复制执行结果');
  };

  const isConnected = () => props.server().status === 'running';

  return (
    <View class="relative flex-1 overflow-hidden" style={{ backgroundColor: palette().canvasBg }}>
      {/* 主内容画布 */}
      <Scroll class="absolute inset-0" contentClass="pt-[68px] pb-10 px-9 gap-5 grow">
        {/* 顶部元信息 */}
        <View class="flex-row items-center justify-center gap-2">
          <StatusDot status={props.server().status} size={7} />
          <Text class="text-[12.5px]" style={{ color: palette().textTertiary }}>
            {props.server().name} · {statusLabel(props.server().status)} · 工具调试
          </Text>
        </View>

        {/* 工具名称与说明 */}
        <View class="flex-col gap-1.5">
          <Text
            class="text-[21px] font-bold tracking-tight"
            style={{
              color: palette().textPrimary,
              fontFamily: 'SF Mono, Menlo, monospace',
            }}
          >
            {props.tool().name}
          </Text>
          {props.tool().description.length > 0 && (
            <Text class="text-[13.5px] leading-5" style={{ color: palette().textSecondary }}>
              {props.tool().description}
            </Text>
          )}
        </View>

        {/* 未连接时就地提供「立即连接」按钮，不必退出调试页 */}
        {!isConnected() && (
          <View
            class="flex-row items-center justify-between gap-3 rounded-[12px] px-3.5 py-2.5"
            style={{ backgroundColor: palette().statusConnectingBg }}
          >
            <View class="min-w-0 flex-1 flex-row items-center gap-2">
              <Icon name="alert" size={14.5} color={palette().statusConnectingDot} />
              <Text
                class="min-w-0 flex-1 text-[12.5px]"
                style={{ color: palette().statusConnectingText }}
              >
                {props.server().status === 'connecting'
                  ? '正在连接服务，连接成功后即可运行…'
                  : '当前服务尚未连接，可直接在此连接后运行工具。'}
              </Text>
            </View>
            <Button
              disabled={props.busy()}
              onPress={() => props.onConnectServer(props.server().id)}
              class="h-7 shrink-0 flex-row items-center gap-1.5 rounded-full px-3 disabled:opacity-45"
              style={[pureGlassStyle(), pressTransitionStyle()]}
              hoverStyle={glassHoverStyle(dark())}
              activeStyle={pressActiveStyle(0.95)}
            >
              <SpinningIcon
                name="refresh"
                spinning={props.busy()}
                size={12}
                color={palette().iconPrimary}
              />
              <Text class="text-[12px] font-medium" style={{ color: palette().textPrimary }}>
                {props.busy() ? '连接中…' : '立即连接'}
              </Text>
            </Button>
          </View>
        )}

        <View class="h-[1px]" style={{ backgroundColor: palette().hairline }} />

        {/* 参数区：无参工具不渲染多余卡片和 JSON 编辑框 */}
        {hasParams() ? (
          <View
            class="flex-col gap-4 rounded-[14px] p-4"
            style={{ backgroundColor: palette().groupedSurface }}
          >
            <View class="flex-row items-center justify-between">
              <Text class="text-[12.5px] font-semibold" style={{ color: palette().textSecondary }}>
                输入参数 ({props.tool().params.length})
              </Text>
              <Button
                onPress={handleResetParams}
                class="rounded-md px-2 py-0.5"
                style={pressTransitionStyle()}
                hoverStyle={rowHoverStyle(dark())}
                activeStyle={pressActiveStyle(0.95)}
              >
                <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                  重置参数
                </Text>
              </Button>
            </View>

            <StageReveal
              triggerKey={inputMode}
              direction={() => (inputMode() === 'json' ? 'right' : 'left')}
              class="flex-col"
            >
              {inputMode() === 'form' ? (
                <View class="flex-col gap-3.5">
                  {props.tool().params.map((param) => {
                    const val = () => formValues()[param.name];
                    const strVal = () => (typeof val() === 'string' ? (val() as string) : '');
                    const isJsonField = param.type === 'object' || param.type === 'array';

                    return (
                      <View class="flex-col gap-1.5">
                        <View class="flex-row items-center justify-between gap-2">
                          <View class="flex-row items-center gap-1.5">
                            <Text
                              class="text-[13px] font-semibold"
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
                        </View>

                        {param.description.length > 0 && (
                          <Text
                            class="text-[12px] leading-4"
                            style={{ color: palette().textSecondary }}
                          >
                            {param.description}
                          </Text>
                        )}

                        {param.type === 'boolean' ? (
                          /* 三态布尔胶囊：明确区分 未设置 / true / false，随时可收回 */
                          <View class="flex-row items-center gap-1.5 pt-0.5">
                            {(
                              [
                                { label: '未设置', value: undefined },
                                { label: 'true', value: true },
                                { label: 'false', value: false },
                              ] as const
                            ).map((opt) => {
                              if (param.required && opt.value === undefined) return null;
                              const selected = () => val() === opt.value;
                              return (
                                <Button
                                  selected={selected()}
                                  onPress={() => setField(param.name, opt.value)}
                                  class="h-7 items-center justify-center rounded-full px-3"
                                  style={[
                                    {
                                      backgroundColor: selected()
                                        ? palette().brandSoft
                                        : dark()
                                          ? 'rgba(255,255,255,0.06)'
                                          : 'rgba(0,0,0,0.045)',
                                      borderWidth: 1,
                                      borderColor: selected()
                                        ? palette().brand
                                        : palette().hairline,
                                    },
                                    colorTransitionStyle(MOTION_DURATION.fast),
                                  ]}
                                >
                                  <Text
                                    class="text-[12px] font-medium"
                                    style={{
                                      color: selected()
                                        ? palette().brandText
                                        : palette().textSecondary,
                                      fontFamily:
                                        opt.value === undefined
                                          ? undefined
                                          : 'SF Mono, Menlo, monospace',
                                    }}
                                  >
                                    {opt.label}
                                  </Text>
                                </Button>
                              );
                            })}
                          </View>
                        ) : param.type === 'enum' && param.enumValues ? (
                          <View class="flex-row flex-wrap gap-1.5 pt-0.5">
                            {param.enumValues.map((opt) => {
                              const selected = () => strVal() === opt;
                              return (
                                <Button
                                  selected={selected()}
                                  onPress={() => setField(param.name, selected() ? '' : opt)}
                                  class="h-7 items-center justify-center rounded-full px-3"
                                  style={[
                                    {
                                      backgroundColor: selected()
                                        ? palette().brandSoft
                                        : dark()
                                          ? 'rgba(255,255,255,0.06)'
                                          : 'rgba(0,0,0,0.045)',
                                      borderWidth: 1,
                                      borderColor: selected()
                                        ? palette().brand
                                        : palette().hairline,
                                    },
                                    colorTransitionStyle(MOTION_DURATION.fast),
                                  ]}
                                >
                                  <Text
                                    class="text-[12px] font-medium"
                                    style={{
                                      color: selected()
                                        ? palette().brandText
                                        : palette().textSecondary,
                                      fontFamily: 'SF Mono, Menlo, monospace',
                                    }}
                                  >
                                    {opt}
                                  </Text>
                                </Button>
                              );
                            })}
                          </View>
                        ) : isJsonField ? (
                          <View
                            class="h-[92px] rounded-xl p-2.5"
                            style={[
                              {
                                backgroundColor: dark()
                                  ? 'rgba(0,0,0,0.28)'
                                  : 'rgba(255,255,255,0.85)',
                                borderWidth: 1,
                                borderColor: palette().hairline,
                              },
                              colorTransitionStyle(MOTION_DURATION.fast),
                            ]}
                            focusWithinStyle={inputFocusStyle(dark())}
                          >
                            <Input
                              multiline
                              autoCorrect={false}
                              autoCapitalize="none"
                              value={strVal()}
                              onChange={(e) => setField(param.name, e.value)}
                              placeholder={
                                param.type === 'array'
                                  ? '["item1", "item2"]'
                                  : '{\n  "key": "value"\n}'
                              }
                              class="flex-1 text-[12px] text-foreground"
                              style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                            />
                          </View>
                        ) : (
                          <View
                            class="h-9 justify-center rounded-xl px-3"
                            style={[
                              {
                                backgroundColor: dark()
                                  ? 'rgba(0,0,0,0.28)'
                                  : 'rgba(255,255,255,0.85)',
                                borderWidth: 1,
                                borderColor: palette().hairline,
                              },
                              colorTransitionStyle(MOTION_DURATION.fast),
                            ]}
                            focusWithinStyle={inputFocusStyle(dark())}
                          >
                            <Input
                              autoCorrect={false}
                              autoCapitalize="none"
                              value={strVal()}
                              onChange={(e) => setField(param.name, e.value)}
                              onSubmit={() => {
                                if (isConnected() && !running()) void handleExecute();
                              }}
                              placeholder={
                                param.defaultValue !== undefined
                                  ? `默认：${String(param.defaultValue)}`
                                  : param.type === 'number' || param.type === 'integer'
                                    ? '输入数字…'
                                    : `输入 ${param.name}…`
                              }
                              class="text-[13px] text-foreground"
                              style={
                                param.type === 'number' || param.type === 'integer'
                                  ? { fontFamily: 'SF Mono, Menlo, monospace' }
                                  : undefined
                              }
                            />
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>
              ) : (
                <View class="flex-col gap-1.5">
                  <Text class="text-[12px]" style={{ color: palette().textTertiary }}>
                    直接编辑传给工具的 JSON 对象参数
                  </Text>
                  <View
                    class="h-[168px] rounded-xl p-3"
                    style={[
                      {
                        backgroundColor: dark() ? 'rgba(0,0,0,0.28)' : 'rgba(255,255,255,0.85)',
                        borderWidth: 1,
                        borderColor: palette().hairline,
                      },
                      colorTransitionStyle(MOTION_DURATION.fast),
                    ]}
                    focusWithinStyle={inputFocusStyle(dark())}
                  >
                    <Input
                      multiline
                      autoCorrect={false}
                      autoCapitalize="none"
                      value={rawJson()}
                      onChange={(e) => {
                        rawJson.set(e.value);
                        saveDraftToCache();
                      }}
                      placeholder={'{\n  \n}'}
                      class="flex-1 text-[12.5px] text-foreground"
                      style={{ fontFamily: 'SF Mono, Menlo, monospace' }}
                    />
                  </View>
                </View>
              )}
            </StageReveal>

            <Collapsible
              open={Boolean(validationError())}
              reveal
              revealSpring={MOTION_SPRING.disclosure}
              content={
                <View style={errorShake.style}>
                  {validationError() && (
                    <Text class="text-[12.5px]" style={{ color: palette().statusErrorText }}>
                      {validationError()}
                    </Text>
                  )}
                </View>
              }
            />
          </View>
        ) : (
          <View
            class="flex-row items-center justify-between rounded-[14px] px-4 py-3.5"
            style={{ backgroundColor: palette().groupedSurface }}
          >
            <Text class="text-[13px]" style={{ color: palette().textSecondary }}>
              此工具无需任何输入参数，点击右上角「运行工具」即可直接调用。
            </Text>
          </View>
        )}

        {/* 调用失败诊断卡片 */}
        <Collapsible
          open={Boolean(executionError())}
          reveal
          revealSpring={MOTION_SPRING.disclosure}
          content={
            executionError() ? (
              <View
                class="flex-col gap-2 rounded-[14px] p-4"
                style={{ backgroundColor: palette().statusErrorBg }}
              >
                <View class="flex-row items-center gap-2">
                  <Icon name="alert" size={15} color={palette().statusErrorDot} />
                  <Text
                    class="text-[13px] font-semibold"
                    style={{ color: palette().statusErrorText }}
                  >
                    调用失败
                  </Text>
                </View>
                <View selectable>
                  <Text
                    class="text-[12.5px] leading-5"
                    style={{
                      color: palette().statusErrorText,
                      fontFamily: 'SF Mono, Menlo, monospace',
                    }}
                  >
                    {executionError()}
                  </Text>
                </View>
              </View>
            ) : (
              <View />
            )
          }
        />

        {/* 返回结果卡片 */}
        <Collapsible
          open={Boolean(resultData())}
          reveal
          revealSpring={MOTION_SPRING.disclosure}
          content={(() => {
            const res = resultData();
            if (!res) return <View />;
            return (
              <View
                class="flex-col gap-2.5 rounded-[14px] p-4"
                style={{
                  backgroundColor: res.isError
                    ? palette().statusErrorBg
                    : dark()
                      ? 'rgba(0, 0, 0, 0.28)'
                      : 'rgba(0, 0, 0, 0.035)',
                }}
              >
                <View class="flex-row items-center justify-between">
                  <Text
                    class="text-[12px] font-semibold"
                    style={{
                      color: res.isError ? palette().statusErrorText : palette().brandText,
                      fontFamily: 'SF Mono, Menlo, monospace',
                    }}
                  >
                    {res.isError ? '工具返回错误' : '执行成功'} · {res.elapsedMs}
                    ms
                  </Text>
                  <Button
                    onPress={handleCopyResult}
                    class="flex-row items-center gap-1 rounded-md px-2 py-1"
                    style={pressTransitionStyle()}
                    hoverStyle={rowHoverStyle(dark())}
                    activeStyle={pressActiveStyle(0.94)}
                  >
                    <CopyIcon
                      copied={copyState.isCopied('result')}
                      size={13}
                      color={palette().iconSecondary}
                    />
                    <Text class="text-[12px]" style={{ color: palette().textSecondary }}>
                      {copyState.isCopied('result') ? '已复制' : '复制结果'}
                    </Text>
                  </Button>
                </View>

                <Scroll class="max-h-[340px]" contentClass="pr-2">
                  <View selectable>
                    <Text
                      class="text-[12.5px] leading-5"
                      style={{
                        color: res.isError ? palette().statusErrorText : palette().textPrimary,
                        fontFamily: 'SF Mono, Menlo, monospace',
                      }}
                    >
                      {res.output}
                    </Text>
                  </View>
                </Scroll>
              </View>
            );
          })()}
        />
      </Scroll>

      {/* 顶部悬浮 Liquid Glass 工具栏 */}
      <View class="absolute top-0 left-0 right-0" style={{ pointerEvents: 'box-none' }}>
        <TitleBar class="h-[56px] w-full flex-row items-center justify-between gap-3 px-4">
          {/* 左侧返回胶囊 */}
          <Button
            accessibilityLabel="返回服务详情"
            tooltip={glassTooltip('返回工具列表', 'bottom')}
            onPress={props.onBack}
            class="h-[36px] shrink-0 flex-row items-center gap-1 rounded-full pl-2.5 pr-3.5"
            style={[pureGlassStyle({ fallbackBlur: 22 }), pressTransitionStyle()]}
            hoverStyle={glassHoverStyle(dark())}
            activeStyle={pressActiveStyle(0.95)}
          >
            <View style={{ transform: [{ rotate: '180deg' }] }}>
              <Icon name="chevron-right" size={16} color={palette().iconPrimary} />
            </View>
            <Text class="text-[13px] font-medium" style={{ color: palette().textPrimary }}>
              返回
            </Text>
          </Button>

          {/* 中间模式切换胶囊（原生 Tabs 物理弹簧滑块） */}
          {hasParams() ? (
            <Tabs
              orientation="horizontal"
              accessibilityLabel="参数输入模式"
              class="h-[36px] flex-row items-center gap-0.5 rounded-full px-1.5"
              style={pureGlassStyle({ fallbackBlur: 22 })}
              indicatorClass="inset-y-[4px] rounded-full"
              indicatorStyle={segmentedIndicatorStyle(dark())}
            >
              {(
                [
                  { key: 'form', label: '参数表单' },
                  { key: 'json', label: 'JSON' },
                ] as const
              ).map((tab) => {
                const active = () => inputMode() === tab.key;
                return (
                  <Tab
                    selected={active()}
                    onPress={() => switchMode(tab.key)}
                    class="h-[28px] items-center justify-center rounded-full px-3"
                    hoverStyle={active() ? undefined : rowHoverStyle(dark())}
                  >
                    <Text
                      class="text-[13px]"
                      style={{
                        color: active() ? palette().textPrimary : palette().textSecondary,
                        fontWeight: active() ? '600' : '400',
                      }}
                    >
                      {tab.label}
                    </Text>
                  </Tab>
                );
              })}
            </Tabs>
          ) : (
            <View />
          )}

          {/* 右侧执行主按钮（运行中可点击取消等待） */}
          <Button
            accessibilityLabel={running() ? '停止等待' : `运行 ${props.tool().name}`}
            tooltip={glassTooltip(
              running()
                ? '停止等待当前调用'
                : hasParams() && inputMode() === 'form'
                  ? formatShortcut('按 Enter 或点击运行')
                  : '运行当前工具',
              'bottom',
            )}
            disabled={!running() && !isConnected()}
            onPress={() => void handleExecute()}
            class="h-[36px] shrink-0 flex-row items-center gap-1.5 rounded-full px-4 disabled:opacity-40"
            style={[
              {
                backgroundColor: running() ? palette().statusErrorDot : palette().brand,
              },
              pressTransitionStyle(),
            ]}
            hoverStyle={{ opacity: 0.92 }}
            activeStyle={pressActiveStyle(0.95)}
          >
            <Icon name={running() ? 'stop' : 'play'} size={12} color="#ffffff" />
            <Text class="text-[13px] font-semibold text-white">
              {running() ? '停止等待' : '运行工具'}
            </Text>
          </Button>
        </TitleBar>
      </View>
    </View>
  );
}
