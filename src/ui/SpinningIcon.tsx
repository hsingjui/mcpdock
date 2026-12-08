import { type ColorValue, reduceMotion, View } from 'nsh';

import { Icon, type IconName } from './Icon';

export interface SpinningIconProps {
  name: IconName;
  spinning: boolean;
  size?: number;
  color?: ColorValue;
}

/**
 * 旋转加载图标：仅在加载中以 30Hz 低能耗平滑旋转，减少动态效果下保持静止
 */
export function SpinningIcon(props: SpinningIconProps) {
  const active = () => props.spinning && !reduceMotion();
  return (
    <View
      style={
        active()
          ? {
              animationName: 'spin',
              animationDuration: 900,
              animationTimingFunction: 'linear',
              animationIterationCount: 'infinite',
              animationFrameRate: 30,
            }
          : { animationName: 'none' }
      }
    >
      <Icon name={props.name} size={props.size} color={props.color} />
    </View>
  );
}
