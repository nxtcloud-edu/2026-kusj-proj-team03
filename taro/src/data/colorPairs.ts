import type { ThemeColorName } from './theme'

export interface ColorPair {
  fg: ThemeColorName
  bg: ThemeColorName
  minRatio: number
}

// 허용된 텍스트 전경/배경 조합. 실측 대비가 모두 본문 기준 AA(4.5:1)를 넘으므로
// Gold도 작은 글자의 강조(숫자, 핵심 단어)에 쓸 수 있다. 실측값: Gold/Deep Navy 8.95, Gold/Dark Purple 7.33.
export const ALLOWED_TEXT_PAIRS = [
  { fg: 'ivory', bg: 'deepNavy', minRatio: 4.5 },
  { fg: 'ivory', bg: 'darkPurple', minRatio: 4.5 },
  { fg: 'ivoryMuted', bg: 'deepNavy', minRatio: 4.5 },
  { fg: 'ivoryMuted', bg: 'darkPurple', minRatio: 4.5 },
  { fg: 'gold', bg: 'deepNavy', minRatio: 4.5 },
  { fg: 'gold', bg: 'darkPurple', minRatio: 4.5 },
  { fg: 'deepNavy', bg: 'gold', minRatio: 4.5 },
  { fg: 'deepNavy', bg: 'ivory', minRatio: 4.5 },
  { fg: 'gold', bg: 'deepNavy', minRatio: 3 },
] as const satisfies readonly ColorPair[]

// 허용된 UI 요소 조합: Gold 밑줄, 포커스 링, 일러스트 선 (3:1 이상)
export const ALLOWED_UI_PAIRS = [
  { fg: 'gold', bg: 'deepNavy', minRatio: 3 },
  { fg: 'gold', bg: 'darkPurple', minRatio: 3 },
] as const satisfies readonly ColorPair[]