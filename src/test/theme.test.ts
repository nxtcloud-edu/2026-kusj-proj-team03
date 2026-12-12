import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { THEME_COLORS, type ThemeColorName } from '../data/theme'

// Vite rewrites the literal `new URL('...', import.meta.url)` pattern into an
// asset URL (http://localhost:3000/...) under jsdom, so pass the base via a variable.
const baseUrl = import.meta.url
const css = readFileSync(new URL('../index.css', baseUrl), 'utf-8')
const themeBlock = /@theme\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''

const TOKENS: readonly (readonly [string, ThemeColorName])[] = [
  ['deep-navy', 'deepNavy'],
  ['dark-purple', 'darkPurple'],
  ['gold', 'gold'],
  ['ivory', 'ivory'],
  ['ivory-muted', 'ivoryMuted'],
]

function tokenValue(name: string): string | undefined {
  const m = new RegExp(`--color-${name}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(themeBlock)
  return m?.[1]
}

describe('theme.ts와 index.css @theme 토큰 일치', () => {
  // Validates: Requirements 6.5, 6.12
  it('@theme 블록이 존재한다', () => {
    expect(themeBlock).not.toBe('')
  })

  it.each(TOKENS)('--color-%s 값이 THEME_COLORS.%s와 같다', (name, key) => {
    expect(tokenValue(name)?.toLowerCase()).toBe(THEME_COLORS[key].toLowerCase())
  })

  it('색상 토큰은 정확히 다섯 개다', () => {
    expect(Object.keys(THEME_COLORS)).toHaveLength(5)
    expect(themeBlock.match(/--color-[\w-]+\s*:/g)).toHaveLength(5)
  })
})
