import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MotionConfig } from 'motion/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { createAppRoutes } from '../router'

const DEFINED_PATHS = ['/', '/archetype', '/mission', '/report', '/fortune']
const ALL_PATHS = [...DEFINED_PATHS, '/unknown']

function renderAt(path: string) {
  const router = createMemoryRouter(createAppRoutes(), {
    initialEntries: [path],
  })
  return render(
    <MotionConfig reducedMotion="user">
      <RouterProvider router={router} />
    </MotionConfig>,
  )
}

afterEach(cleanup)

describe('접근성과 의미 구조', () => {
  // **Validates: Requirements 10.1**
  it('index.html의 html 요소에 lang="ko"가 있다', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf-8')
    expect(html).toMatch(/<html[^>]*\slang="ko"/)
  })

  // **Validates: Requirements 10.2**
  it.each(ALL_PATHS)('%s: header, main, footer는 1개, nav는 1개 이상', (path) => {
    const { container } = renderAt(path)
    expect(container.querySelectorAll('header')).toHaveLength(1)
    expect(container.querySelectorAll('main')).toHaveLength(1)
    expect(container.querySelectorAll('footer')).toHaveLength(1)
    expect(container.querySelectorAll('nav').length).toBeGreaterThanOrEqual(1)
  })

  // **Validates: Requirements 10.4, 10.5**
  it.each(ALL_PATHS)(
    '%s: 정보성 SVG는 aria-label을 갖고 나머지 SVG는 숨겨진다',
    (path) => {
      const { container } = renderAt(path)
      const svgs = Array.from(container.querySelectorAll('svg'))
      expect(svgs.length).toBeGreaterThan(0)
      for (const svg of svgs) {
        if (svg.getAttribute('role') === 'img') {
          const label = svg.getAttribute('aria-label') ?? ''
          expect(label.trim().length).toBeGreaterThanOrEqual(1)
          expect(label.length).toBeLessThanOrEqual(150)
        } else {
          expect(svg.closest('[aria-hidden="true"]')).not.toBeNull()
        }
      }
    },
  )

  // **Validates: Requirements 10.5**
  it('운세 카테고리 상징과 ArcaneWheel은 숨겨진 장식이다', () => {
    const { container } = renderAt('/')
    const tiles = container.querySelectorAll('#fortune-entry li svg')
    expect(tiles).toHaveLength(5)
    tiles.forEach((svg) => {
      expect(svg.closest('[aria-hidden="true"]')).not.toBeNull()
    })
    const wheels = Array.from(container.querySelectorAll('svg')).filter(
      (svg) => svg.getAttribute('viewBox') === '0 0 200 200',
    )
    expect(wheels.length).toBeGreaterThan(0)
    wheels.forEach((svg) => {
      expect(svg.closest('[aria-hidden="true"]')).not.toBeNull()
    })
  })

  // **Validates: Requirements 10.7**
  it('첫 Tab 초점은 "본문 바로가기" 링크이다', async () => {
    const user = userEvent.setup()
    renderAt('/')
    await user.tab()
    const active = document.activeElement as HTMLElement
    expect(active).toHaveTextContent('본문 바로가기')
    expect(active).toHaveAttribute('href', '#main')
  })

  // **Validates: Requirements 10.7**
  it('Main_Page의 Tab 순서는 문서 순서와 같고 각 요소는 한 번만 초점을 받는다', async () => {
    const user = userEvent.setup()
    const { container } = renderAt('/')
    const expected = Array.from(
      container.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ),
    )
    expect(expected.length).toBeGreaterThan(0)

    const visited: Element[] = []
    for (let i = 0; i < expected.length; i += 1) {
      await user.tab()
      visited.push(document.activeElement as Element)
    }
    expect(visited).toEqual(expected)
    expect(new Set(visited).size).toBe(expected.length)

    // 한 바퀴를 돌면 브라우저 UI(body)로 나가고, 다음 Tab에서 처음으로 돌아온다.
    await user.tab()
    expect(document.activeElement).toBe(document.body)
    await user.tab()
    expect(document.activeElement).toBe(expected[0])
  })
})
