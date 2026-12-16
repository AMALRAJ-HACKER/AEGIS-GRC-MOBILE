import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { colors as baseColors, water } from '@/lib/design-tokens';

export type ThemeMode = 'light' | 'dark';

export type Palette = {
  navy: string;
  navyLight: string;
  white: string;
  lightBlue: string;
  lightBlue2: string;
  border: string;
  text: string;
  textMuted: string;
  teal: string;
  tealLight: string;
  amber: string;
  amberLight: string;
  red: string;
  redLight: string;
  success: string;
  bg: string;
  surface: string;
  surfaceAlt: string;
  inputBg: string;
  heading: string;
  primary: string;
  onPrimary: string;
  secondaryBg: string;
  overlay: string;
  successBg: string;
  warningBg: string;
  criticalBg: string;
  infoBg: string;
  neutralBg: string;
  water100: string;
  water200: string;
  water300: string;
  water400: string;
  water500: string;
  water600: string;
  water700: string;
  water800: string;
  water900: string;
  waterDark100: string;
  waterDark200: string;
  waterDark300: string;
  waterDark400: string;
  waterDark500: string;
  waterDark600: string;
  waterDark700: string;
  waterDark800: string;
  waterDark900: string;
};

export const lightPalette: Palette = {
  ...baseColors,
  ...water,
  surface: baseColors.surface,
  surfaceAlt: baseColors.canvas,
  inputBg: baseColors.surface,
  heading: baseColors.navy,
  primary: baseColors.navy,
  onPrimary: baseColors.white,
  secondaryBg: baseColors.surface,
  overlay: baseColors.overlay,
  successBg: baseColors.emeraldLight,
  warningBg: baseColors.amberLight,
  criticalBg: baseColors.crimsonLight,
  infoBg: baseColors.accentLight,
  neutralBg: baseColors.surfaceSubtle,
};

// Light mode only: darkPalette aliases lightPalette until a future dark theme is explicitly designed.
export const darkPalette: Palette = lightPalette;

type ThemeContextValue = {
  mode: ThemeMode;
  isDark: boolean;
  colors: Palette;
  setMode: (mode: ThemeMode) => void;
  toggle: () => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'light',
  isDark: false,
  colors: lightPalette,
  setMode: () => {},
  toggle: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const setMode = useCallback((_next: ThemeMode) => {
    // Intentionally locked to light mode.
  }, []);

  const toggle = useCallback(() => {
    // Intentionally locked to light mode.
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode: 'light',
      isDark: false,
      colors: lightPalette,
      setMode,
      toggle,
    }),
    [setMode, toggle],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
