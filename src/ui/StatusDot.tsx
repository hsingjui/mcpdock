import { colorScheme, reduceMotion, Text, View } from 'nsh';

import { MOTION_DURATION, MOTION_EASING } from '../motion';
import type { ServerStatus } from '../state/types';
import { semanticPalette } from '../theme';

export function statusLabel(status: ServerStatus): string {
  switch (status) {
    case 'running':
      return '运行中';
    case 'connecting':
      return '连接中';
    case 'error':
      return '连接异常';
    case 'disabled':
      return '已停用';
    case 'stopped':
      return '未连接';
  }
}

export function statusColors(status: ServerStatus, dark: boolean) {
  const palette = semanticPalette(dark);
  switch (status) {
    case 'running':
      return {
        dot: palette.statusRunningDot,
        text: palette.statusRunningText,
        bg: palette.statusRunningBg,
      };
    case 'connecting':
      return {
        dot: palette.statusConnectingDot,
        text: palette.statusConnectingText,
        bg: palette.statusConnectingBg,
      };
    case 'error':
      return {
        dot: palette.statusErrorDot,
        text: palette.statusErrorText,
        bg: palette.statusErrorBg,
      };
    default:
      return {
        dot: palette.statusMutedDot,
        text: palette.statusMutedText,
        bg: palette.statusMutedBg,
      };
  }
}

export function StatusDot(props: {
  status: ServerStatus;
  size?: number;
  hollowWhenDisabled?: boolean;
}) {
  const size = () => props.size ?? 8;
  const dark = () => colorScheme() === 'dark';
  const palette = () => semanticPalette(dark());
  const color = () => statusColors(props.status, dark()).dot;
  const isHollow = () => Boolean(props.hollowWhenDisabled) && props.status === 'disabled';
  const isConnecting = () => props.status === 'connecting';
  const pulseActive = () => isConnecting() && !reduceMotion();

  return (
    <View class="relative items-center justify-center" style={{ width: size(), height: size() }}>
      {pulseActive() && (
        <View
          class="absolute"
          style={{
            width: size(),
            height: size(),
            borderRadius: 999,
            backgroundColor: color(),
            opacity: 0.45,
            animationName: 'ping',
            animationDuration: 1500,
            animationTimingFunction: 'ease-out',
            animationIterationCount: 'infinite',
            animationFrameRate: 30,
          }}
        />
      )}
      <View
        style={{
          width: size(),
          height: size(),
          borderRadius: 999,
          backgroundColor: isHollow() ? 'transparent' : color(),
          borderWidth: isHollow() ? 1.5 : 0,
          borderColor: isHollow() ? palette().statusMutedDot : 'transparent',
          transitionProperty: 'background-color, border-color, opacity',
          transitionDuration: MOTION_DURATION.standard,
          transitionTimingFunction: MOTION_EASING.outExpo,
        }}
      />
    </View>
  );
}

export function StatusBadge(props: { status: ServerStatus }) {
  const dark = () => colorScheme() === 'dark';
  const colors = () => statusColors(props.status, dark());

  return (
    <View
      class="flex-row items-center gap-1.5 rounded-full px-2.5 py-0.5"
      style={{
        backgroundColor: colors().bg,
        transitionProperty: 'background-color',
        transitionDuration: MOTION_DURATION.standard,
        transitionTimingFunction: MOTION_EASING.outExpo,
      }}
    >
      <StatusDot status={props.status} size={7} />
      <Text class="text-[12px] font-medium" style={{ color: colors().text }}>
        {statusLabel(props.status)}
      </Text>
    </View>
  );
}
