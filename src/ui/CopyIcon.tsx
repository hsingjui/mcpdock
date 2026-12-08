import { type ColorValue, colorScheme, reduceMotion, View } from 'nsh';

import { MOTION_DURATION, MOTION_EASING, MOTION_SPRING } from '../motion';
import { semanticPalette } from '../theme';
import { Icon } from './Icon';

export interface CopyIconProps {
  copied: boolean;
  size?: number;
  color?: ColorValue;
  copiedColor?: ColorValue;
}

/**
 * 复制确认双层图标：copy ↔ check 在同一像素原点平滑交叉缩放切换
 */
export function CopyIcon(props: CopyIconProps) {
  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());
  const size = () => props.size ?? 14;
  const reduced = () => reduceMotion();

  const transitionStyle = () =>
    reduced()
      ? {
          transitionProperty: 'opacity',
          transitionDuration: MOTION_DURATION.exit,
          transitionTimingFunction: MOTION_EASING.outExpo,
        }
      : {
          transitionProperty: 'opacity, transform',
          transitionDuration: MOTION_DURATION.standard,
          transitionTimingFunction: MOTION_SPRING.toggleCss,
        };

  return (
    <View class="relative items-center justify-center" style={{ width: size(), height: size() }}>
      <View
        class="absolute inset-0 items-center justify-center"
        style={{
          opacity: props.copied ? 0 : 1,
          ...(reduced() ? {} : { transform: [{ scale: props.copied ? 0.6 : 1 }] }),
          ...transitionStyle(),
        }}
      >
        <Icon name="copy" size={size()} color={props.color ?? palette().iconSecondary} />
      </View>
      <View
        class="absolute inset-0 items-center justify-center"
        style={{
          opacity: props.copied ? 1 : 0,
          ...(reduced() ? {} : { transform: [{ scale: props.copied ? 1 : 0.55 }] }),
          ...transitionStyle(),
        }}
      >
        <Icon name="check" size={size()} color={props.copiedColor ?? palette().brand} />
      </View>
    </View>
  );
}
