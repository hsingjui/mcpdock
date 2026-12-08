import { colorScheme, reduceMotion, type ViewStyle } from 'nsh';

/**
 * MCPDock 统一苹果级动效语言（唯一事实来源）
 *
 * 设计原则：
 * 1. 动效用于解释空间与状态变化（从哪来、到哪去、是否被接受），绝不做无意义装饰。
 * 2. 指数减速进场（起步干脆、尾段顺滑），退场比进场短 30–40%。
 * 3. 高频微交互使用原生 UI 线程物理弹簧，随时可打断、自然接力。
 * 4. 严格尊重系统「减少动态效果」：剥离位移/缩放/旋转/循环脉动，保留 120ms 原位柔和淡入淡出。
 */

export const MOTION_DURATION = {
  /** 极快反馈：Tooltip 退场、细小状态指示 */
  instant: 100,
  /** 高频交互：hover、选中切换、列表切项、边框聚焦 */
  fast: 140,
  /** 标准进场：Popover、搜索栏、Tab 内容、局部状态卡片 */
  standard: 180,
  /** 重点转场：页面推进、Dialog 卡片、Toast 浮现 */
  emphasis: 220,
  /** 弹层退场：比进场更干脆利落 */
  exit: 120,
  /** 错误横向轻摇提示 */
  shake: 280,
} as const;

export const MOTION_EASING = {
  /** Apple 指数减速：首帧 16ms 即走 21.5%，起步干脆、尾段丝滑 */
  outExpo: 'cubic-bezier(0.22, 1, 0.36, 1)',
  /** Apple 面板推进曲线 */
  iosSheet: 'cubic-bezier(0.32, 0.72, 0, 1)',
  /** 轻快加速离场 */
  inExit: 'cubic-bezier(0.4, 0, 1, 1)',
} as const;

export const MOTION_EASING_TUPLE = {
  outExpo: [0.22, 1, 0.36, 1] as [number, number, number, number],
  iosSheet: [0.32, 0.72, 0, 1] as [number, number, number, number],
  inExit: [0.4, 0, 1, 1] as [number, number, number, number],
} as const;

export const MOTION_SPRING = {
  /** 按键按压回弹：快、紧实、零晃动 */
  pressCss: 'spring(520, 34)',
  /** Switch 滑块 / Checkbox 对勾 / 箭头旋转 */
  toggleCss: 'spring(480, 30)',
  /** 原生 Collapsible 展开/收起：临界阻尼不弹跳晃眼 */
  disclosure: { stiffness: 380, damping: 34, mass: 1 },
  /** 模态卡片 / Toast 浮现：沉稳丝滑、可打断接力 */
  sheet: { stiffness: 360, damping: 32, mass: 1 },
  /** 轻盈微件确认（图标切换、勾选弹出） */
  pop: { stiffness: 500, damping: 30, mass: 1 },
} as const;

/**
 * 按钮与交互触发器的统一过渡样式
 */
export function pressTransitionStyle(): ViewStyle {
  if (reduceMotion()) {
    return {
      transitionProperty: 'opacity, background-color, border-color',
      transitionDuration: MOTION_DURATION.exit,
      transitionTimingFunction: MOTION_EASING.outExpo,
    };
  }
  return {
    transitionProperty: 'transform, opacity, background-color, border-color',
    transitionDuration: MOTION_DURATION.fast,
    transitionTimingFunction: MOTION_SPRING.pressCss,
  };
}

/**
 * 按钮按下态（activeStyle）：
 * - 正常模式：克制微缩（圆钮 0.93，胶囊/文字按钮 0.97），物理回弹
 * - 减少动态效果：剥离缩放，仅柔和降不透明度（绝不写 scale: 1 避免触发无意义缩放过渡）
 */
export function pressActiveStyle(scale = 0.96): ViewStyle {
  if (reduceMotion()) {
    return { opacity: 0.72 };
  }
  return {
    transform: [{ scale }],
    opacity: 0.88,
  };
}

/**
 * 玻璃圆钮 / 玻璃胶囊悬停提亮
 */
export function glassHoverStyle(dark?: boolean): ViewStyle {
  const isDark = dark ?? colorScheme() === 'dark';
  return {
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.035)',
  };
}

/**
 * 通用颜色 / 边框过渡（列表行、输入框外框、状态徽章）
 */
export function colorTransitionStyle(duration: number = MOTION_DURATION.fast): ViewStyle {
  return {
    transitionProperty: 'background-color, border-color, opacity',
    transitionDuration: duration,
    transitionTimingFunction: MOTION_EASING.outExpo,
  };
}

/**
 * 列表项 / 源列表项悬停与按压底色
 */
export function rowHoverStyle(dark?: boolean): ViewStyle {
  const isDark = dark ?? colorScheme() === 'dark';
  return {
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.038)',
  };
}

export function rowActiveStyle(dark?: boolean): ViewStyle {
  const isDark = dark ?? colorScheme() === 'dark';
  return {
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(0, 0, 0, 0.062)',
  };
}

/**
 * 卡片/轻按钮悬停与按压底色
 */
export function subtleHoverStyle(dark?: boolean): ViewStyle {
  const isDark = dark ?? colorScheme() === 'dark';
  return {
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(0, 0, 0, 0.065)',
  };
}

/**
 * 输入框外框聚焦态（focusWithinStyle），配 colorTransitionStyle()
 */
export function inputFocusStyle(dark?: boolean): ViewStyle {
  const isDark = dark ?? colorScheme() === 'dark';
  return {
    borderColor: isDark ? 'rgba(48, 209, 88, 0.72)' : 'rgba(24, 160, 88, 0.65)',
  };
}

type OverlayPlacement = 'top' | 'bottom' | 'left' | 'right';

function offsetForPlacement(placement: OverlayPlacement, distance: number): ViewStyle {
  switch (placement) {
    case 'top':
      return { transform: [{ translateY: distance }, { scale: 0.965 }] };
    case 'bottom':
      return { transform: [{ translateY: -distance }, { scale: 0.965 }] };
    case 'left':
      return { transform: [{ translateX: distance }, { scale: 0.965 }] };
    case 'right':
      return { transform: [{ translateX: -distance }, { scale: 0.965 }] };
  }
}

/**
 * Popover 统一进退场配置（基于 NSH 原生 starting/ending 样式，零裸 setTimeout，可打断）
 */
export function popoverMotionProps(placement: OverlayPlacement = 'bottom') {
  const reduced = reduceMotion();
  const baseTransition: ViewStyle = reduced
    ? {
        transitionProperty: 'opacity',
        transitionDuration: MOTION_DURATION.exit,
        transitionTimingFunction: MOTION_EASING.outExpo,
      }
    : {
        transitionProperty: 'opacity, transform',
        transitionDuration: MOTION_DURATION.standard,
        transitionTimingFunction: MOTION_EASING.outExpo,
      };

  const startingStyle: ViewStyle = reduced
    ? { opacity: 0 }
    : { opacity: 0, ...offsetForPlacement(placement, 5) };

  const endingStyle: ViewStyle = reduced
    ? {
        opacity: 0,
        transitionDuration: MOTION_DURATION.instant,
        transitionTimingFunction: MOTION_EASING.inExit,
      }
    : {
        opacity: 0,
        ...offsetForPlacement(placement, 3),
        transitionDuration: MOTION_DURATION.exit,
        transitionTimingFunction: MOTION_EASING.inExit,
      };

  return {
    baseTransition,
    popupStartingStyle: startingStyle,
    popupEndingStyle: endingStyle,
  };
}

/**
 * ContextMenu 统一进退场配置
 */
export function contextMenuMotionProps() {
  const reduced = reduceMotion();
  const baseTransition: ViewStyle = reduced
    ? {
        transitionProperty: 'opacity',
        transitionDuration: MOTION_DURATION.instant,
        transitionTimingFunction: MOTION_EASING.outExpo,
      }
    : {
        transitionProperty: 'opacity, transform',
        transitionDuration: 150,
        transitionTimingFunction: MOTION_EASING.outExpo,
      };

  const popupStartingStyle: ViewStyle = reduced
    ? { opacity: 0 }
    : { opacity: 0, transform: [{ scale: 0.96 }, { translateY: -3 }] };

  const popupEndingStyle: ViewStyle = reduced
    ? {
        opacity: 0,
        transitionDuration: 90,
        transitionTimingFunction: MOTION_EASING.inExit,
      }
    : {
        opacity: 0,
        transform: [{ scale: 0.975 }],
        transitionDuration: MOTION_DURATION.instant,
        transitionTimingFunction: MOTION_EASING.inExit,
      };

  return {
    baseTransition,
    popupStartingStyle,
    popupEndingStyle,
  };
}

/**
 * Tooltip 统一进退场配置
 */
export function tooltipMotionProps(placement: OverlayPlacement = 'bottom') {
  const reduced = reduceMotion();
  const baseTransition: ViewStyle = reduced
    ? {
        transitionProperty: 'opacity',
        transitionDuration: MOTION_DURATION.instant,
        transitionTimingFunction: MOTION_EASING.outExpo,
      }
    : {
        transitionProperty: 'opacity, transform',
        transitionDuration: 130,
        transitionTimingFunction: MOTION_EASING.outExpo,
      };

  const startingStyle: ViewStyle = reduced
    ? { opacity: 0 }
    : { opacity: 0, ...offsetForPlacement(placement, 3) };

  const endingStyle: ViewStyle = reduced
    ? {
        opacity: 0,
        transitionDuration: 85,
        transitionTimingFunction: MOTION_EASING.inExit,
      }
    : {
        opacity: 0,
        ...offsetForPlacement(placement, 2),
        transitionDuration: 90,
        transitionTimingFunction: MOTION_EASING.inExit,
      };

  return {
    delay: 420,
    baseTransition,
    startingStyle,
    endingStyle,
  };
}

/**
 * 原生 Tabs 指示器统一样式（macOS 26 玻璃胶囊滑块）
 */
export function segmentedIndicatorStyle(dark?: boolean): ViewStyle {
  const isDark = dark ?? colorScheme() === 'dark';
  return {
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.075)',
    borderRadius: 999,
  };
}

/**
 * 校验错误 / 拒绝动作的克制横向轻摇关键帧（±4.5pt，苹果密码错误同款节奏）
 */
export const SHAKE_KEYFRAMES = [
  { offset: 0, value: 0 },
  { offset: 0.2, value: -4.5 },
  { offset: 0.42, value: 4.2 },
  { offset: 0.64, value: -2.8 },
  { offset: 0.84, value: 1.4 },
  { offset: 1, value: 0 },
];

export const SHAKE_TRANSLATE_X = [0, -4.5, 4.2, -2.8, 1.4, 0];

/**
 * 统一触发校验错误的克制横向轻摇（尊重 reduceMotion）
 */
export function playErrorShake(motion: {
  play: (options: {
    keyframes: Record<string, number[]>;
    duration: number;
    easing: [number, number, number, number];
  }) => Promise<unknown>;
}): void {
  if (reduceMotion()) return;
  void motion.play({
    keyframes: { translateX: SHAKE_TRANSLATE_X },
    duration: MOTION_DURATION.shake,
    easing: MOTION_EASING_TUPLE.outExpo,
  });
}
