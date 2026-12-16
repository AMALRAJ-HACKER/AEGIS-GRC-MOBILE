/**
 * AEGIS GRC — Single Source of Truth for Mobile Design Tokens
 * Light mode only. Physical archival paper + navy + Archival Cerulean.
 */

export const palette = {
  // Brand structure & single disciplined accent
  navy: '#0F2D52',
  navyDark: '#0A2038',
  navyLight: '#EAEFF5',
  accent: '#0C5E7B',
  accentDark: '#094860',
  accentLight: '#E7F1F5',

  // Semantic status colours (status communication only)
  emerald: '#0F7B55',
  emeraldLight: '#ECFDF5',
  amber: '#B4690E',
  amberText: '#854D0A', // >= 4.5:1 on white / amberLight for <18pt text
  amberLight: '#FFFBEB',
  crimson: '#C4322B',
  crimsonLight: '#FEF2F2',

  // Physical paper surfaces & stone hairlines
  canvas: '#F6F5F1',
  surface: '#FFFFFF',
  surfaceSubtle: '#EFECE5',
  line: '#E4E2DC',
  lineStrong: '#CBC8BF',

  // Ink ramp
  ink: '#111827',
  inkSecondary: '#475569',
  inkMuted: '#5B6678', // >= 4.5:1 against both #FFFFFF and #F6F5F1 canvas

  // Non-text muted chart/rule accent
  slateRule: '#647082',
  overlay: 'rgba(15, 45, 82, 0.42)',
} as const;

/**
 * Legacy-keyed palette exported for existing components & ThemeProvider.
 * All hex values resolve exclusively to the locked AEGIS palette above.
 */
export const colors = {
  navy: palette.navy,
  navyDark: palette.navyDark,
  navyLight: palette.navyLight,
  accent: palette.accent,
  accentDark: palette.accentDark,
  accentLight: palette.accentLight,
  white: palette.surface,
  lightBlue: palette.navyLight,
  lightBlue2: palette.surfaceSubtle,
  border: palette.line,
  borderStrong: palette.lineStrong,
  text: palette.ink,
  textSecondary: palette.inkSecondary,
  textMuted: palette.inkMuted,
  teal: palette.accent,
  tealLight: palette.accentLight,
  emerald: palette.emerald,
  emeraldLight: palette.emeraldLight,
  amber: palette.amber,
  amberText: palette.amberText,
  amberLight: palette.amberLight,
  crimson: palette.crimson,
  crimsonLight: palette.crimsonLight,
  red: palette.crimson,
  redLight: palette.crimsonLight,
  success: palette.emerald,
  bg: palette.canvas,
  canvas: palette.canvas,
  surface: palette.surface,
  surfaceSubtle: palette.surfaceSubtle,
  line: palette.line,
  lineStrong: palette.lineStrong,
  ink: palette.ink,
  inkSecondary: palette.inkSecondary,
  inkMuted: palette.inkMuted,
  slateRule: palette.slateRule,
  overlay: palette.overlay,
} as const;

export const water = {
  water100: palette.surface,
  water200: palette.canvas,
  water300: palette.surfaceSubtle,
  water400: palette.lineStrong,
  water500: palette.accent,
  water600: palette.accentDark,
  water700: palette.navy,
  water800: palette.navyDark,
  water900: palette.ink,

  waterDark100: palette.ink,
  waterDark200: palette.navyDark,
  waterDark300: palette.navy,
  waterDark400: palette.inkSecondary,
  waterDark500: palette.accent,
  waterDark600: palette.accentDark,
  waterDark700: palette.navy,
  waterDark800: palette.navyDark,
  waterDark900: palette.ink,
} as const;

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  none: 0,
  sm: 4,
  md: 8,
  control: 8,
  lg: 12,
  card: 12,
  xl: 16,
  hero: 16,
  full: 999,
} as const;

export const elevation = {
  none: {
    shadowColor: 'transparent',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },
  card: {
    shadowColor: palette.navy,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 2,
    elevation: 1,
  },
  sheet: {
    shadowColor: palette.navyDark,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 8,
  },
} as const;

export const fontFamilies = {
  displayLight: 'SourceSerif4_300Light',
  display: 'SourceSerif4_400Regular',
  displayMedium: 'SourceSerif4_500Medium',
  displaySemiBold: 'SourceSerif4_600SemiBold',
  displayBold: 'SourceSerif4_700Bold',
  sans: 'IBMPlexSans_400Regular',
  sansMedium: 'IBMPlexSans_500Medium',
  sansSemiBold: 'IBMPlexSans_600SemiBold',
  sansBold: 'IBMPlexSans_700Bold',
  mono: 'IBMPlexMono_400Regular',
  monoMedium: 'IBMPlexMono_500Medium',
  monoSemiBold: 'IBMPlexMono_600SemiBold',
} as const;

export const tabularNums = {
  fontVariant: ['tabular-nums'] as ('tabular-nums')[],
};

/**
 * Type scale — minimum 12pt enforced everywhere.
 */
export const typography = {
  heroScore: {
    fontFamily: fontFamilies.displayLight,
    fontSize: 52,
    lineHeight: 56,
    letterSpacing: -1.4,
    ...tabularNums,
  },
  h1: {
    fontFamily: fontFamilies.displayMedium,
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.4,
  },
  h2: {
    fontFamily: fontFamilies.displaySemiBold,
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.3,
  },
  h3: {
    fontFamily: fontFamilies.sansSemiBold,
    fontSize: 17,
    lineHeight: 22,
    letterSpacing: -0.2,
  },
  body: {
    fontFamily: fontFamilies.sans,
    fontSize: 15,
    lineHeight: 22,
    letterSpacing: 0,
  },
  bodyMedium: {
    fontFamily: fontFamilies.sansMedium,
    fontSize: 14,
    lineHeight: 20,
    letterSpacing: 0,
  },
  small: {
    fontFamily: fontFamilies.sans,
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: 0,
  },
  caption: {
    fontFamily: fontFamilies.sansMedium,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.2,
  },
  eyebrow: {
    fontFamily: fontFamilies.monoMedium,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 1.1,
  },
  mono: {
    fontFamily: fontFamilies.mono,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0,
    ...tabularNums,
  },
  monoNum: {
    fontFamily: fontFamilies.monoMedium,
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: -0.1,
    ...tabularNums,
  },
} as const;

export const touchTarget = {
  minSize: 44,
} as const;

/**
 * Motion language — calibrated to the web AEGIS GRC motion system.
 * Critically damped physical spring (no visible bounce) + two easing curves.
 */
export const motion = {
  pressScale: 0.96,
  durations: {
    instant: 100, // button press shrink
    fast: 160, // icon morph
    base: 240, // tabs, counters, list sorting
    slow: 360, // card expand, screen slide
    hero: 560, // one-time dashboard hero count-up
    reducedFade: 150, // reduced-motion cross-fade replacement
    undoWindow: 6000, // reversible action undo countdown
  },
  spring: {
    stiffness: 300,
    damping: 30,
    mass: 1,
  },
  easing: {
    out: [0.22, 1, 0.36, 1] as const,
    inOut: [0.4, 0, 0.2, 1] as const,
  },
  slideDistance: 24,
  listStaggerMs: 20,
  listStaggerCapMs: 300,
  maxAnimatedListRows: 100,
} as const;
