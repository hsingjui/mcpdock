import { type ColorValue, colorScheme, type MacOsBackdrop, type ViewStyle } from 'nsh';

export const BRAND_PRIMARY_LIGHT = '#18a058';
export const BRAND_PRIMARY_DARK = '#30d158';

/**
 * macOS AppKit NSVisualEffectView 材质预设（备忘录同款三栏材质）
 */
export const MAC_BACKDROP = {
  /** 左侧贴边透底源列表（NSVisualEffectMaterial.sidebar + behindWindow） */
  sidebar: {
    material: 'sidebar',
    blending: 'behindWindow',
    state: 'followsWindowActiveState',
  } satisfies MacOsBackdrop,

  /** 弹出层 / 右键菜单材质 */
  popover: {
    material: 'popover',
    blending: 'withinWindow',
    state: 'active',
  } satisfies MacOsBackdrop,
} as const;

/**
 * Apple Liquid Glass（macOS 26+ / iOS 26+）原生液态玻璃样式：
 * - 使用系统原生 `regular` 材质，由 AppKit `NSGlassEffectView` 自行绘制内部折射与亮白内高光环；
 * - 不使用 `borderWidth`（避免向内遮挡原生内高光），改为外侧 0.5pt 极细 `outline` 轮廓线 + 极轻环境投影，
 *   对齐 macOS 26 备忘录工具栏按钮的浮起层次感（在纯白画布与浅灰侧栏上都保持清晰边界）；
 * - 保留 `backdropFilter` 供旧系统及非 Apple 平台回退。
 */
export function pureGlassStyle(options?: {
  variant?: 'regular' | 'clear';
  tint?: ColorValue;
  fallbackBlur?: number;
}): ViewStyle {
  const dark = colorScheme() === 'dark';

  if (dark) {
    // 深色模式下原生 NSGlassEffectView 的银白高光环与深色底天然具备强对比度：
    // 不加外圈暗色 outline（避免把高光环勒出黑边），仅保留极轻环境微影。
    return {
      glassEffect: options?.variant ?? 'regular',
      ...(options?.tint !== undefined ? { glassTintColor: options.tint } : {}),
      backdropFilter: `blur(${options?.fallbackBlur ?? 24}px)`,
      boxShadow: '0 2px 8px rgba(0, 0, 0, 0.08)',
    };
  }

  // 浅色模式下玻璃内高光环与浅色侧栏/纯白画布接近，需补外侧 0.5pt 极细轮廓线与极轻微影。
  return {
    glassEffect: options?.variant ?? 'regular',
    ...(options?.tint !== undefined ? { glassTintColor: options.tint } : {}),
    backdropFilter: `blur(${options?.fallbackBlur ?? 24}px)`,
    outlineWidth: 0.5,
    outlineColor: 'rgba(0, 0, 0, 0.14)',
    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.035)',
  };
}

/**
 * macOS 26 备忘录结构 + MCPDock 翡翠绿品牌色板
 */
export function semanticPalette(dark: boolean) {
  return {
    brand: dark ? '#30d158' : '#18a058',
    brandText: dark ? '#4ade80' : '#138246',
    brandSoft: dark ? 'rgba(48, 209, 88, 0.16)' : 'rgba(24, 160, 88, 0.11)',

    textPrimary: dark ? 'rgba(255, 255, 255, 0.90)' : 'rgba(0, 0, 0, 0.86)',
    textSecondary: dark ? 'rgba(255, 255, 255, 0.56)' : 'rgba(0, 0, 0, 0.52)',
    textTertiary: dark ? 'rgba(255, 255, 255, 0.36)' : 'rgba(0, 0, 0, 0.38)',
    iconPrimary: dark ? '#ffffff' : '#000000',
    iconSecondary: dark ? 'rgba(255, 255, 255, 0.52)' : 'rgba(0, 0, 0, 0.48)',

    statusRunningDot: dark ? '#30d158' : '#28a745',
    statusRunningText: dark ? '#4ade80' : '#1c7d36',
    statusRunningBg: dark ? 'rgba(48, 209, 88, 0.15)' : 'rgba(40, 167, 69, 0.10)',

    statusConnectingDot: dark ? '#ffd60a' : '#d98a00',
    statusConnectingText: dark ? '#fde047' : '#a86800',
    statusConnectingBg: dark ? 'rgba(255, 214, 10, 0.15)' : 'rgba(217, 138, 0, 0.10)',

    statusErrorDot: dark ? '#ff453a' : '#d93025',
    statusErrorText: dark ? '#ff6961' : '#c5221f',
    statusErrorBg: dark ? 'rgba(255, 69, 58, 0.14)' : 'rgba(217, 48, 37, 0.08)',

    statusMutedDot: dark ? 'rgba(255, 255, 255, 0.30)' : 'rgba(0, 0, 0, 0.26)',
    statusMutedText: dark ? 'rgba(255, 255, 255, 0.42)' : 'rgba(0, 0, 0, 0.42)',
    statusMutedBg: dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)',

    /** 中栏 & 右栏纯净白 / 纯深炭内容底 */
    canvasBg: dark ? '#1e1e1e' : '#ffffff',
    listPaneBg: dark ? '#1c1c1e' : '#ffffff',

    /** 左侧源列表选中态（对应备忘录灰色圆角胶囊） */
    sidebarSelectedBg: dark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(0, 0, 0, 0.068)',

    /** 中栏服务选中态（对应备忘录的温润暖黄选块，换成 MCPDock 柔和翡翠绿） */
    noteSelectedBg: dark ? 'rgba(48, 209, 88, 0.22)' : 'rgba(24, 160, 88, 0.16)',

    /** 右栏顶部玻璃大胶囊内活跃项底色 */
    glassActivePillBg: dark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.075)',

    groupedSurface: dark ? 'rgba(255, 255, 255, 0.045)' : 'rgba(0, 0, 0, 0.028)',
    separator: dark ? 'rgba(255, 255, 255, 0.085)' : 'rgba(0, 0, 0, 0.08)',
    hairline: dark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(0, 0, 0, 0.06)',
    glassBorder: dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(0, 0, 0, 0.08)',
  };
}
