import { colorScheme, reduceMotion } from 'nsh';
import { Switch } from 'nsh/base';

import { MOTION_DURATION, MOTION_EASING, MOTION_SPRING } from '../motion';
import { semanticPalette } from '../theme';

export interface AppSwitchProps {
  checked: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  onChange: (checked: boolean) => void;
}

/**
 * 统一苹果物理手感开关：
 * - 按住时滑块向滑动方向轻微拉长（iOS/macOS 26 液态压感）
 * - 松手以原生 UI 线程物理弹簧滑向目标端
 * - 轨道色平滑过渡；开启「减少动态效果」时剥离拉伸形变
 */
export function AppSwitch(props: AppSwitchProps) {
  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());
  const reduced = () => reduceMotion();

  return (
    <Switch
      checked={props.checked}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      onChange={(e) => props.onChange(e.checked)}
      trackClass="h-[22px] w-[38px] rounded-full p-[2px] disabled:opacity-40"
      trackStyle={{
        backgroundColor: props.checked
          ? palette().brand
          : dark()
            ? 'rgba(255, 255, 255, 0.18)'
            : 'rgba(0, 0, 0, 0.16)',
        transitionProperty: 'background-color, opacity',
        transitionDuration: MOTION_DURATION.standard,
        transitionTimingFunction: MOTION_EASING.outExpo,
      }}
      thumbClass={
        reduced()
          ? 'h-[18px] w-[18px] rounded-full bg-white shadow-xs checked:translate-x-[16px]'
          : 'h-[18px] w-[18px] rounded-full bg-white shadow-xs origin-left checked:origin-right active:scale-x-[1.18] checked:translate-x-[16px]'
      }
      thumbStyle={{
        transitionProperty: 'transform',
        transitionDuration: reduced() ? MOTION_DURATION.instant : MOTION_DURATION.standard,
        transitionTimingFunction: reduced() ? MOTION_EASING.outExpo : MOTION_SPRING.toggleCss,
      }}
    />
  );
}
