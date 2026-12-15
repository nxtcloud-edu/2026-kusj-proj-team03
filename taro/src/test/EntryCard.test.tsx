import type { ComponentType } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import ArchetypeEntry from '../components/ArchetypeEntry'
import FortuneEntry from '../components/FortuneEntry'
import MissionEntry from '../components/MissionEntry'
import ReportEntry from '../components/ReportEntry'
import { FEATURES, FORTUNE_CATEGORIES } from '../data/features'
import type { FeatureKey } from '../data/features'
import { FEATURE_PATHS } from '../routes'

afterEach(() => {
  cleanup()
})

interface EntryCase {
  key: FeatureKey
  Entry: ComponentType
  variant: 'core' | 'secondary'
}

const CASES: EntryCase[] = [
  { key: 'archetype', Entry: ArchetypeEntry, variant: 'core' },
  { key: 'mission', Entry: MissionEntry, variant: 'core' },
  { key: 'report', Entry: ReportEntry, variant: 'secondary' },
  { key: 'fortune', Entry: FortuneEntry, variant: 'secondary' },
]

const ROUTE_TABLE = Object.values(FEATURE_PATHS) as string[]

function renderEntry(Entry: ComponentType) {
  return render(
    <MemoryRouter>
      <Entry />
    </MemoryRouter>,
  )
}

describe('Entry 카드', () => {
  // **Validates: Requirements 3.2, 3.13, 4.2, 4.3**
  // Property 3: 모든 Entry 링크의 목적지는 라우트 테이블에 존재한다
  it.each(CASES)(
    '$key Entry는 라우트 테이블에 있는 링크를 정확히 1개 가진다',
    ({ key, Entry }) => {
      renderEntry(Entry)
      const links = screen.getAllByRole('link')
      expect(links).toHaveLength(1)
      const href = links[0].getAttribute('href')
      expect(ROUTE_TABLE).toContain(href)
      expect(href).toBe(FEATURES[key].path)
    },
  )

  // 핵심/보조 카드는 그림 크기와 표시 방식이 다르다
  it.each(CASES)(
    '$key Entry의 CardArt 크기는 variant에 맞다 ($variant)',
    ({ Entry, variant }) => {
      renderEntry(Entry)
      const art = screen.getByRole('img')
      expect(art).toHaveAttribute('data-size', variant === 'core' ? 'lg' : 'sm')
      expect(art.getAttribute('aria-label')?.trim()).toBeTruthy()
    },
  )

  // 핵심 카드는 Dark Purple 면과 큰 제목, 보조 카드는 면 없이 윤곽선/선 위에 놓인 구조
  it.each(CASES)(
    '$key Entry의 표현 방식이 variant에 맞다 ($variant)',
    ({ key, Entry, variant }) => {
      const { container } = renderEntry(Entry)
      const title = screen.getByRole('heading', {
        name: FEATURES[key].entryTitle,
      })
      const frame = container.querySelector('[data-variant]')
      expect(frame).not.toBeNull()
      expect(frame).toHaveAttribute('data-variant', variant)
      if (variant === 'core') {
        expect(frame?.className).toMatch(/surface-(archetype|mission)/)
        expect(title).toHaveClass('font-bold', 'sm:text-5xl')
      } else {
        expect(frame?.className).toMatch(/surface-(report|fortune)/)
        expect(title).toHaveClass('text-2xl')
      }
    },
  )

  it('텍스트 영역에 고정 높이나 내부 스크롤 클래스가 없다', () => {
    for (const { Entry } of CASES) {
      const { container } = renderEntry(Entry)
      for (const el of Array.from(container.querySelectorAll('div, article, p, h3, ul, li'))) {
        const cls = el.getAttribute('class') ?? ''
        expect(cls).not.toMatch(/overflow-y-(auto|scroll)/)
        expect(cls).not.toMatch(/(^|\s)(min-|max-)?h-(\d|\[)/)
      }
      cleanup()
    }
  })
  // **Validates: Requirements 3.15, 4.4**
  it.each(CASES)('$key Entry 링크는 Tab으로 포커스된다', async ({ Entry }) => {
    const user = userEvent.setup()
    renderEntry(Entry)
    await user.tab()
    expect(screen.getByRole('link')).toHaveFocus()
  })

  // **Validates: Requirements 4.4, 4.5**
  it.each(CASES)(
    '$key Entry 링크에서 Enter를 누르면 목적지로 이동한다',
    async ({ key, Entry }) => {
      const user = userEvent.setup()
      render(
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<Entry />} />
            {ROUTE_TABLE.map((path) => (
              <Route
                key={path}
                path={path}
                element={<p>도착: {path}</p>}
              />
            ))}
          </Routes>
        </MemoryRouter>,
      )
      await user.tab()
      await user.keyboard('{Enter}')
      expect(
        screen.getByText(`도착: ${FEATURES[key].path}`),
      ).toBeInTheDocument()
    },
  )
})

describe('FortuneEntry 카테고리', () => {
  function renderedCategories() {
    renderEntry(FortuneEntry)
    return screen.getAllByRole('listitem').map((li) => li.textContent)
  }

  it('FORTUNE_CATEGORIES의 다섯 항목을 모두 표시한다', () => {
    expect(FORTUNE_CATEGORIES).toHaveLength(5)
    renderEntry(FortuneEntry)
    for (const name of FORTUNE_CATEGORIES) {
      expect(screen.getByText(name)).toBeInTheDocument()
    }
  })

  it('FORTUNE_CATEGORIES의 정의 순서대로 표시한다', () => {
    expect(renderedCategories()).toEqual([...FORTUNE_CATEGORIES])
  })

  it('카테고리가 중복되거나 누락되지 않는다', () => {
    const rendered = renderedCategories()
    expect(new Set(rendered).size).toBe(rendered.length)
    expect([...rendered].sort()).toEqual([...FORTUNE_CATEGORIES].sort())
  })
})

describe('글자 색상 역할', () => {
  it('제목은 강조 단어로 나뉘어도 접근 가능한 이름이 전체 제목과 같다', () => {
    for (const { key, Entry } of CASES) {
      renderEntry(Entry)
      expect(
        screen.getByRole('heading', { name: FEATURES[key].entryTitle }),
      ).toBeInTheDocument()
      cleanup()
    }
  })

  it('아키타입 제목은 "아키타입"만 Gold, 나머지는 Ivory다', () => {
    renderEntry(ArchetypeEntry)
    const title = screen.getByRole('heading', { name: FEATURES.archetype.entryTitle })
    expect(title).toHaveClass('text-ivory')
    const gold = title.querySelectorAll('.text-gold')
    expect(gold).toHaveLength(1)
    expect(gold[0].textContent).toBe('아키타입')
  })

  it('아키타입 설명의 "22장"만 Gold 숫자로 강조된다', () => {
    const { container } = renderEntry(ArchetypeEntry)
    const gold = Array.from(container.querySelectorAll('p .text-gold'))
    expect(gold.map((el) => el.textContent)).toEqual(['22장'])
  })

  it('운세 설명의 "다섯 분야"만 Gold로 강조된다', () => {
    const { container } = renderEntry(FortuneEntry)
    const gold = Array.from(container.querySelectorAll('p .text-gold'))
    expect(gold.map((el) => el.textContent)).toEqual(['다섯 분야'])
  })

  it('본문 기본색은 Ivory Muted다', () => {
    const { container } = renderEntry(MissionEntry)
    const body = container.querySelector('p')
    expect(body).toHaveClass('text-ivory-muted')
  })
})