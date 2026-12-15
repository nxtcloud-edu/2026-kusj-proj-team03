// 색상 역할 4종(Deep_Navy, Dark_Purple, Gold, Ivory_Neutral), 토큰 5개.
// ivory와 ivoryMuted는 모두 Ivory_Neutral 역할이다.
// 값은 src/index.css의 @theme 토큰과 같아야 한다.
export const THEME_COLORS = {
  deepNavy: '#0B1026',
  darkPurple: '#2A1B4D',
  gold: '#D4AF37',
  ivory: '#F5EFE0',
  ivoryMuted: '#C9C2D9',
} as const

export type ThemeColorName = keyof typeof THEME_COLORS