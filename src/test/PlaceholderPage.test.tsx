import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MotionConfig } from 'motion/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FEATURE_ORDER,
  FEATURES,
  FORTUNE_CATEGORIES,
} from '../data/features'
import { createAppRoutes } from '../router'
import { formatTitle, MAIN_ROUTE } from '../routes'

function renderAt(path: string) {
  const router = createMemoryRouter(createAppRoutes(), {
    initialEntries: [path],
  })
  render(
    <MotionConfig reducedMotion="user">
      <RouterProvider router={router} />
    </MotionConfig>,
  )
  return router
}

const CASES = FEATURE_ORDER.map(
  (key) =>
    [
      FEATURES[key].path,
      FEATURES[key].pageTitle,
      FEATURES[key].placeholderDescription,
    ] as const,
)

afterEach(cleanup)

describe('PlaceholderPage', () => {
  // **Validates: Requirements 5.1, 5.2, 5.3, 3.6**
  it.each(CASES)(
    '%s 는 이름, 설명, 준비 중 안내와 헤더를 함께 보여 준다',
    (path, title, description) => {
      renderAt(path)
      const main = screen.getByRole('main')

      const heading = within(main).getByRole('heading', { level: 1 })
      expect(heading.textContent).toBe(title)
      expect(title.length).toBeGreaterThanOrEqual(1)
      expect(title.length).toBeLessThanOrEqual(30)

      expect(description.length).toBeGreaterThanOrEqual(1)
      expect(description.length).toBeLessThanOrEqual(200)
      expect(within(main).getByText(description)).toBeTruthy()

      expect(within(main).getAllByText(/준비 중/).length).toBeGreaterThan(0)
      expect(screen.getByRole('banner')).toBeTruthy()
    },
  )

  // **Validates: Requirements 5.4**
  it.each(CASES)('%s 의 메인 링크는 메인 화면으로 이동한다', async (path) => {
    const user = userEvent.setup()
    const router = renderAt(path)
    const link = within(screen.getByRole('main')).getByRole('link', {
      name: '메인으로 돌아가기',
    })
    expect(link.getAttribute('href')).toBe('/')

    await user.click(link)
    expect(router.state.location.pathname).toBe('/')
    expect(
      screen.getByRole('heading', { level: 1, name: 'ARCANA' }),
    ).toBeTruthy()
    expect(document.title).toBe(formatTitle(MAIN_ROUTE.title))
  })

  // **Validates: Requirements 5.5**
  it.each(CASES)('%s 에는 입력 양식 요소가 없다', (path) => {
    renderAt(path)
    const main = screen.getByRole('main')

    expect(
      main.querySelectorAll('input, select, textarea, form').length,
    ).toBe(0)
    expect(main.querySelector('button[type="submit"]')).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  // **Validates: Requirements 5.6**
  it('/fortune 은 다섯 분야 이름을 각각 한 번씩 순서대로 보여 준다', () => {
    renderAt(FEATURES.fortune.path)
    const main = screen.getByRole('main')

    for (const name of FORTUNE_CATEGORIES) {
      expect(within(main).getAllByText(name).length).toBe(1)
    }
    const items = within(main)
      .getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(items).toEqual([...FORTUNE_CATEGORIES])
  })

  it.each(['/archetype', '/mission', '/report'])(
    '%s 에는 운세 분야 목록이 없다',
    (path) => {
      renderAt(path)
      expect(within(screen.getByRole('main')).queryAllByRole('listitem')).toEqual(
        [],
      )
    },
  )
})
