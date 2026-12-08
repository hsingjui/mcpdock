import { createMotion, effect, type JSX, reduceMotion, View, type ViewStyle } from 'nsh';

import { MOTION_DURATION, MOTION_EASING_TUPLE } from '../motion';

export type StageDirection = 'up' | 'forward' | 'backward' | 'left' | 'right' | 'fade';

export interface StageRevealProps {
  /** 每次变化触发一次平滑、可打断的过渡（首次挂载不闪烁） */
  triggerKey: () => string | number | null;
  direction?: () => StageDirection;
  class?: string;
  style?: ViewStyle;
  children?: JSX.Element;
}

/**
 * 舞台与局部内容切换过渡：
 * - 首屏立即可见（不制造首屏闪黑/预隐事故）
 * - 切页、切 Tab、切选中项时给予克制、带空间方向感的交接过渡
 * - 快速连续切换时，新动画自动无缝打断旧动画并从当前帧接力
 * - 开启「减少动态效果」时剥离位移，仅保留 120ms 柔和原位淡入
 */
export function StageReveal(props: StageRevealProps) {
  const motion = createMotion();
  let lastKey: string | number | null | undefined;

  effect(() => {
    const key = props.triggerKey();
    if (lastKey === undefined) {
      lastKey = key;
      return;
    }
    if (key === lastKey) return;
    lastKey = key;

    const dir = props.direction ? props.direction() : 'up';

    if (reduceMotion() || dir === 'fade') {
      void motion.play({
        keyframes: { opacity: [0.45, 1] },
        duration: MOTION_DURATION.exit,
        easing: MOTION_EASING_TUPLE.outExpo,
        ignoreReduceMotion: true,
      });
      return;
    }

    if (dir === 'forward') {
      void motion.play({
        keyframes: {
          opacity: [0.15, 1],
          translateX: [18, 0],
        },
        duration: MOTION_DURATION.emphasis,
        easing: MOTION_EASING_TUPLE.iosSheet,
      });
      return;
    }

    if (dir === 'backward') {
      void motion.play({
        keyframes: {
          opacity: [0.25, 1],
          translateX: [-12, 0],
        },
        duration: MOTION_DURATION.standard,
        easing: MOTION_EASING_TUPLE.iosSheet,
      });
      return;
    }

    if (dir === 'left' || dir === 'right') {
      void motion.play({
        keyframes: {
          opacity: [0.35, 1],
          translateX: [dir === 'right' ? 8 : -8, 0],
        },
        duration: 155,
        easing: MOTION_EASING_TUPLE.outExpo,
      });
      return;
    }

    // 默认 'up'：高频切换极轻极快，从 0.38 透明度起步避免断层感
    void motion.play({
      keyframes: {
        opacity: [0.38, 1],
        translateY: [4, 0],
      },
      duration: 150,
      easing: MOTION_EASING_TUPLE.outExpo,
    });
  });

  return (
    <View class={props.class} style={[props.style, motion.style]}>
      {props.children}
    </View>
  );
}
