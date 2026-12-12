import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Vite가 `new URL('...', import.meta.url)` 리터럴을 자산 URL로 바꾸므로 변수로 전달한다.
const baseUrl = import.meta.url
const css = readFileSync(new URL('../index.css', baseUrl), 'utf-8')
const html = readFileSync(new URL('../../index.html', baseUrl), 'utf-8')
const themeBlock = /@theme\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''

function stack(name: string): string[] {
  const m = new RegExp(`--font-${name}\\s*:\\s*([^;]+);`).exec(themeBlock)
  return (m?.[1] ?? '').split(',').map((s) => s.trim().replace(/['"]/g, ''))
}

describe('타이포그래피 글꼴 스택', () => {
  it('로고, 제목, 본문 글꼴 스택이 모두 정의되어 있다', () => {
    expect(stack('logo').length).toBeGreaterThan(3)
    expect(stack('display').length).toBeGreaterThan(3)
    expect(stack('sans').length).toBeGreaterThan(3)
  })

  it('각 스택은 일반 계열(serif / sans-serif)로 끝나 대체 글꼴이 보장된다', () => {
    expect(stack('logo').at(-1)).toBe('serif')
    expect(stack('display').at(-1)).toBe('serif')
    expect(stack('sans').at(-1)).toBe('sans-serif')
  })

  it('한글 제목 스택에는 명조 계열 글꼴이 포함된다', () => {
    const display = stack('display').join('|')
    expect(display).toMatch(/Noto Serif KR|Nanum Myeongjo|Batang|AppleMyungjo/)
  })

  it('본문 스택에는 한글 산세리프 글꼴이 포함된다', () => {
    expect(stack('sans').join('|')).toMatch(/Pretendard|Noto Sans KR|Malgun Gothic/)
  })

  it('외부 웹폰트를 불러오지 않는다', () => {
    expect(css).not.toMatch(/@import\s+url|@font-face|fonts\.googleapis|fonts\.gstatic/)
    expect(html).not.toMatch(/fonts\.googleapis|fonts\.gstatic|<link[^>]+stylesheet/)
  })
})
