/**
 * Design tokens for the car cockpit UI.
 * Dark theme first, plus light theme. Near-black background, layered dark-grey
 * surfaces, one accent colour (electric blue). Green, amber and red are reserved
 * for status only. All screens must consume these tokens — no hard-coded styles.
 */

import { Platform } from 'react-native';

export const Colors = {
  light: {
    text: '#0A0A0F',
    textSecondary: '#5A5F6B',
    background: '#F5F6F8',
    backgroundElement: '#FFFFFF',
    backgroundSelected: '#E6E8EC',
    accent: '#0A84FF',
    accentText: '#FFFFFF',
    statusOnline: '#1E9E57',
    statusOffline: '#8A8F98',
    statusWarning: '#C77700',
    statusDanger: '#D02B2B',
    border: '#D9DCE1',
  },
  dark: {
    text: '#F2F3F5',
    textSecondary: '#9AA0AB',
    background: '#0A0A0F',
    backgroundElement: '#16171C',
    backgroundSelected: '#22242B',
    accent: '#3FA9FF',
    accentText: '#04121F',
    statusOnline: '#34C759',
    statusOffline: '#6B7280',
    statusWarning: '#FFAE40',
    statusDanger: '#FF4D4F',
    border: '#2A2C33',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

export const Fonts = Platform.select({
  ios: {
    sans: 'system-ui',
    serif: 'ui-serif',
    rounded: 'ui-rounded',
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

/** 8-pt spacing scale. `touch` is the minimum 48dp touch target. */
export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
  touch: 48,
} as const;

export const Radius = {
  sm: 8,
  md: 12,
  lg: 20,
  pill: 999,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;