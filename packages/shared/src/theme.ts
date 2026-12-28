/** Design tokens. */
export const colors = {
  bg: '#0B0B14',
  bgElevated: '#141423',
  card: '#1A1A2E',
  cardHover: '#222239',
  border: '#2A2A44',
  text: '#F5F5FA',
  textMuted: '#A0A0BE',
  textFaint: '#6B6B88',

  accent: '#FF4F81',
  accent2: '#9B6BFF',
  accent3: '#FF9A4F',

  male: '#4F8CFF',
  female: '#FF5FA2',
  both: '#9B6BFF',

  success: '#3DDC97',
  warning: '#FFC24F',
  danger: '#FF5A5A',
} as const;

/** Brand gradient: pink → violet → orange. */
export const brandGradient = ['#FF4F81', '#9B6BFF', '#FF9A4F'] as const;

export const partColor = { male: colors.male, female: colors.female, both: colors.both } as const;
export const partLabel = { male: 'Male', female: 'Female', both: 'Both' } as const;

export const radius = { sm: 8, md: 14, lg: 20, xl: 28, full: 999 } as const;
export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const verdictColor = {
  great: colors.success,
  good: '#7FD4FF',
  sharp: colors.warning,
  flat: colors.warning,
  late: colors.accent3,
  missed: colors.danger,
} as const;
