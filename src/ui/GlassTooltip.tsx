import { colorScheme, Text } from 'nsh';
import { Tooltip } from 'nsh/base';

import { tooltipMotionProps } from '../motion';
import { pureGlassStyle, semanticPalette } from '../theme';

export function glassTooltip(
  label: string,
  placement: 'top' | 'bottom' | 'left' | 'right' = 'bottom',
) {
  const dark = colorScheme() === 'dark';
  const palette = semanticPalette(dark);
  const motion = tooltipMotionProps(placement);

  return (
    <Tooltip
      placement={placement}
      delay={motion.delay}
      class="rounded-[7px] px-2 py-1"
      style={[pureGlassStyle({ fallbackBlur: 18 }), motion.baseTransition]}
      startingStyle={motion.startingStyle}
      endingStyle={motion.endingStyle}
    >
      <Text class="text-[11px] font-medium" style={{ color: palette.textPrimary }}>
        {label}
      </Text>
    </Tooltip>
  );
}
