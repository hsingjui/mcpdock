import {
  Clipboard,
  colorScheme,
  createMotion,
  effect,
  reduceMotion,
  signal,
  Text,
  View,
} from 'nsh';
import { Button } from 'nsh/base';

import {
  MOTION_DURATION,
  MOTION_EASING_TUPLE,
  MOTION_SPRING,
  pressActiveStyle,
  pressTransitionStyle,
  subtleHoverStyle,
} from '../motion';
import { pureGlassStyle, semanticPalette } from '../theme';
import { Icon } from './Icon';
import { createCopyState } from './useCopyState';

export interface ToastItem {
  id: number;
  message: string;
  isError?: boolean;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ToastBannerProps {
  toast: () => ToastItem | null;
  onDismiss?: () => void;
}

/**
 * 底部可打断液态玻璃 Toast：
 * - 进场：弹簧轻浮 + 淡入
 * - 连续新通知到来：不闪灭，就地轻脉动更新文案并取消任何离场收尾
 * - 离场：等待退场动画 Promise 真正 finished 后再卸载，绝不依赖裸 setTimeout 中途掐断
 * - 减少动态效果：原位柔和淡入淡出，无位移缩放
 */
export function ToastBanner(props: ToastBannerProps) {
  const rendered = signal<ToastItem | null>(null);
  const motion = createMotion({ initial: { opacity: 0, translateY: 12, scale: 0.96 } });
  let lastId: number | null = null;
  let shown = false;

  effect(() => {
    const next = props.toast();
    const reduced = reduceMotion();

    if (next) {
      const isUpdate = shown && lastId !== null && lastId !== next.id;
      lastId = next.id;
      rendered.set(next);

      if (!shown) {
        shown = true;
        if (reduced) {
          motion.translateY.set(0);
          motion.scale.set(1);
          void motion.play({
            keyframes: { opacity: [0, 1] },
            duration: MOTION_DURATION.exit,
            easing: MOTION_EASING_TUPLE.outExpo,
            ignoreReduceMotion: true,
          });
        } else {
          motion.opacity.set(0);
          motion.translateY.set(12);
          motion.scale.set(0.96);
          void motion.play({
            keyframes: {
              opacity: [0, 1],
              translateY: [12, 0],
              scale: [0.96, 1],
            },
            spring: MOTION_SPRING.sheet,
          });
        }
      } else if (isUpdate) {
        // 新通知顶替旧通知：极轻脉冲交代内容已更新
        if (reduced) {
          void motion.play({
            keyframes: { opacity: [0.7, 1] },
            duration: MOTION_DURATION.instant,
            easing: MOTION_EASING_TUPLE.outExpo,
            ignoreReduceMotion: true,
          });
        } else {
          void motion.play({
            keyframes: {
              opacity: [0.85, 1],
              scale: [0.97, 1],
              translateY: [2, 0],
            },
            duration: 150,
            easing: MOTION_EASING_TUPLE.outExpo,
          });
        }
      }
      return;
    }

    if (!shown) return;
    shown = false;
    lastId = null;

    const exitPromise = reduced
      ? motion.play({
          keyframes: { opacity: [1, 0] },
          duration: MOTION_DURATION.instant,
          easing: MOTION_EASING_TUPLE.inExit,
          ignoreReduceMotion: true,
        })
      : motion.play({
          keyframes: {
            opacity: [1, 0],
            translateY: [0, 8],
            scale: [1, 0.965],
          },
          duration: MOTION_DURATION.exit,
          easing: MOTION_EASING_TUPLE.inExit,
        });

    void exitPromise.then(({ finished }) => {
      if (finished && !shown) {
        rendered.set(null);
      }
    });
  });

  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());
  const copyState = createCopyState(1200);

  return (
    <View
      class="absolute bottom-5 left-0 right-0 items-center"
      style={{ pointerEvents: 'box-none' }}
    >
      {(() => {
        const item = rendered();
        if (!item) return null;
        const copyKey = String(item.id);
        return (
          <View
            class="max-w-[560px] flex-row items-center gap-2.5 rounded-full px-4 py-2"
            style={[pureGlassStyle({ fallbackBlur: 24 }), motion.style]}
          >
            <Icon
              name={item.isError ? 'alert' : 'check'}
              size={13.5}
              color={item.isError ? palette().statusErrorDot : palette().brand}
            />
            <Text
              class="min-w-0 shrink text-[12.5px] font-medium"
              style={{
                color: item.isError ? palette().statusErrorText : palette().textPrimary,
                numberOfLines: 2,
              }}
            >
              {item.message}
            </Text>

            {item.actionLabel && item.onAction && (
              <Button
                onPress={() => {
                  const action = item.onAction;
                  props.onDismiss?.();
                  action?.();
                }}
                class="h-6 shrink-0 items-center justify-center rounded-full px-2.5"
                style={[{ backgroundColor: palette().brandSoft }, pressTransitionStyle()]}
                hoverStyle={{ opacity: 0.9 }}
                activeStyle={pressActiveStyle(0.95)}
              >
                <Text class="text-[11.5px] font-semibold" style={{ color: palette().brandText }}>
                  {item.actionLabel}
                </Text>
              </Button>
            )}

            {item.isError && (
              <Button
                accessibilityLabel="复制错误信息"
                onPress={() => {
                  void Clipboard.writeText(item.message);
                  copyState.markCopied(copyKey);
                }}
                class="h-6 shrink-0 items-center justify-center rounded-full px-2"
                style={[{ backgroundColor: palette().groupedSurface }, pressTransitionStyle()]}
                hoverStyle={subtleHoverStyle(dark())}
                activeStyle={pressActiveStyle(0.94)}
              >
                <Text class="text-[11px] font-medium" style={{ color: palette().textSecondary }}>
                  {copyState.isCopied(copyKey) ? '已复制' : '复制'}
                </Text>
              </Button>
            )}

            {item.isError && props.onDismiss && (
              <Button
                accessibilityLabel="关闭提示"
                onPress={props.onDismiss}
                class="h-5 w-5 shrink-0 items-center justify-center rounded-full"
                style={pressTransitionStyle()}
                hoverStyle={subtleHoverStyle(dark())}
                activeStyle={pressActiveStyle(0.9)}
              >
                <Icon name="x" size={11} color={palette().textTertiary} />
              </Button>
            )}
          </View>
        );
      })()}
    </View>
  );
}
