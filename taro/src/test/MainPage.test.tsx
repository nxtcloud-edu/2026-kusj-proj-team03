import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import MainPage from '../pages/MainPage'

const ENTRY_IDS = [
  'archetype-entry',
  'mission-entry',
  'report-entry',
  'fortune-entry',
] as const

const WIDTHS = [320, 767, 768, 1023, 1024, 1280, 1920]

const originalWidth = window.innerWidth

function renderMain() {
  return render(
    <MemoryRouter>
      <MainPage />
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  window.innerWidth = originalWidth
})

describe('MainPage Entry 순서', () => {
  // **Validates: Requirements 3.1, 8.7**
  it.each(WIDTHS)(
    '너비 %ipx에서 Entry 루트의 DOM 순서는 Archetype, Mission, Report, Fortune이다',
    (width) => {
      window.innerWidth = width
      const { container } = renderMain()
      const roots = ENTRY_IDS.map((id) => {
        const el = container.querySelector(`#${id}`)
        expect(el).not.toBeNull()
        return el as Element
      })
      for (let i = 0; i < roots.length - 1; i += 1) {
        expect(
          roots[i].compareDocumentPosition(roots[i + 1]) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
      }
    },
  )
})

describe('MainPage 구조', () => {
  // **Validates: Requirements 2.1, 3.1**
  it('IntroSection 다음 첫 섹션의 첫 Entry는 archetype-entry이다', () => {
    const { container } = renderMain()
    const sections = container.querySelectorAll('section')
    const firstEntrySection = sections[1]
    const firstEntry = firstEntrySection.querySelector('[id$="-entry"]')
    expect(firstEntry?.id).toBe('archetype-entry')
    const intro = sections[0]
    expect(
      intro.compareDocumentPosition(firstEntrySection) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  // **Validates: Requirements 3.16**
  it('두 섹션의 h2 제목이 있다', () => {
    renderMain()
    const headings = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent)
    expect(headings).toContain('먼저 만나볼 두 가지')
    expect(headings).toContain('조금 더 깊이 살펴보기')
  })

  // **Validates: Requirements 10.3**
  it('비어 있지 않은 h1이 정확히 1개이다', () => {
    renderMain()
    const h1s = screen.getAllByRole('heading', { level: 1 })
    expect(h1s).toHaveLength(1)
    expect(h1s[0].textContent?.trim()).toBeTruthy()
  })
})
