import { describe, expect, it } from 'vitest'
import { ALLOWED_TEXT_PAIRS, ALLOWED_UI_PAIRS, type ColorPair } from '../data/colorPairs'
import { THEME_COLORS } from '../data/theme'
import { contrastRatio } from './contrast'

const textPairs: readonly ColorPair[] = ALLOWED_TEXT_PAIRS
const uiPairs: readonly ColorPair[] = ALLOWED_UI_PAIRS

// 투명도를 얹은 면의 실제 색을 계산한다 (예: Dark Purple 위에 Ivory 12%)
function blend(top: string, bottom: string, alpha: number): string {
  const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const [t, b] = [parse(top), parse(bottom)]
  const mixed = t.map((c, i) => Math.round(c * alpha + b[i] * (1 - alpha)))
  return `#${mixed.map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

describe('허용된 색상 조합의 대비', () => {
  it.each(textPairs.map((p) => [`${p.fg} on ${p.bg} (>= ${p.minRatio})`, p] as const))(
    'text pair %s',
    (_name, pair) => {
      const ratio = contrastRatio(THEME_COLORS[pair.fg], THEME_COLORS[pair.bg])
      expect(ratio).toBeGreaterThanOrEqual(pair.minRatio)
    },
  )

  it.each(uiPairs.map((p) => [`${p.fg} on ${p.bg}`, p] as const))(
    'UI pair %s has contrast >= 3',
    (_name, pair) => {
      const ratio = contrastRatio(THEME_COLORS[pair.fg], THEME_COLORS[pair.bg])
      expect(ratio).toBeGreaterThanOrEqual(3)
    },
  )

  it('작은 글자에 쓰는 Gold는 실측 대비가 AA(4.5:1) 이상이다', () => {
    const { gold, deepNavy, darkPurple } = THEME_COLORS
    expect(contrastRatio(gold, deepNavy)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(gold, darkPurple)).toBeGreaterThanOrEqual(4.5)
  })

  it('조명(Ivory 12%)이 겹친 Dark Purple 위에서도 글자 대비가 유지된다', () => {
    const { gold, ivory, ivoryMuted, darkPurple } = THEME_COLORS
    const lit = blend(ivory, darkPurple, 0.12)
    expect(contrastRatio(gold, lit)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(ivoryMuted, lit)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(ivory, lit)).toBeGreaterThanOrEqual(4.5)
  })
})