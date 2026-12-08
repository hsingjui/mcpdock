import {
  Animated,
  type ColorValue,
  createAnimatedValue,
  effect,
  reduceMotion,
  Text,
  type TextStyle,
  View,
} from 'nsh';

import { MOTION_DURATION, MOTION_EASING_TUPLE } from '../motion';

export interface AnimatedCountProps {
  value: number;
  prefix?: string;
  suffix?: string;
  class?: string;
  style?: TextStyle;
  color?: ColorValue;
}

/**
 * 等宽数字 + 数值变化轻反馈：
 * - 使用 tabular-nums 保证数字变动时不左右抖动重排
 * - 数值上升时轻浮入，下降时轻落入，变化一目了然但极度克制
 * - 开启「减少动态效果」时仅平稳更新数字，无位移
 */
export function AnimatedCount(props: AnimatedCountProps) {
  const opacity = createAnimatedValue(1);
  const translateY = createAnimatedValue(0);
  let prevValue: number | undefined;

  effect(() => {
    const next = props.value;
    if (prevValue === undefined) {
      prevValue = next;
      return;
    }
    if (next === prevValue) return;
    const delta = next - prevValue;
    prevValue = next;

    if (reduceMotion()) {
      opacity.set(0.65);
      void opacity.timing(1, {
        duration: MOTION_DURATION.exit,
        easing: MOTION_EASING_TUPLE.outExpo,
      });
      return;
    }

    opacity.set(0.45);
    translateY.set(delta > 0 ? 3.5 : -3.5);
    void Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 160,
        easing: MOTION_EASING_TUPLE.outExpo,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 170,
        easing: MOTION_EASING_TUPLE.outExpo,
      }),
    ]).start();
  });

  return (
    <View
      style={{
        opacity,
        transform: [{ translateY }],
      }}
    >
      <Text
        class={props.class}
        style={[
          {
            fontVariant: ['tabular-nums'],
            numberOfLines: 1,
            ...(props.color ? { color: props.color } : {}),
          },
          props.style,
        ]}
      >
        {`${props.prefix ?? ''}${props.value}${props.suffix ?? ''}`}
      </Text>
    </View>
  );
}
