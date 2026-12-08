import { type ColorValue, reduceMotion, View } from 'nsh';

import { MOTION_DURATION, MOTION_SPRING } from '../motion';
import { Icon } from './Icon';

export interface AnimatedChevronProps {
  expanded?: boolean;
  open?: boolean;
  size?: number;
  color?: ColorValue;
}

/**
 * 同源旋转展开箭头：单图标 0° ↔ 90° 弹簧旋转，告别硬切两个图标
 */
export function AnimatedChevron(props: AnimatedChevronProps) {
  const reduced = () => reduceMotion();
  const isOpen = () => Boolean(props.expanded ?? props.open);
  return (
    <View
      style={{
        transform: [{ rotate: isOpen() ? '90deg' : '0deg' }],
        ...(reduced()
          ? {}
          : {
              transitionProperty: 'transform',
              transitionDuration: MOTION_DURATION.standard,
              transitionTimingFunction: MOTION_SPRING.toggleCss,
            }),
      }}
    >
      <Icon name="chevron-right" size={props.size ?? 14} color={props.color} />
    </View>
  );
}
