import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MotionConfig } from 'motion/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { FEATURE_ORDER, FEATURES } from '../data/features'
import { createAppRoutes } from '../router'
import { formatTitle, MAIN_ROUTE, NOT_FOUND_TITLE } from '../routes'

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

const DEFINED = [
  { path: MAIN_ROUTE.path, title: MAIN_ROUTE.title, heading: 'ARCANA' },
  ...FEATURE_ORDER.map((key) => ({
    path: FEATURES[key].path,
    title: FEATURES[key].pageTitle,
    heading: FEATURES[key].pageTitle,
  })),
].map((d) => [d.path, d.title, d.heading] as const)

const UNDEFINED = [
  '/unknown',
  '/archetype/1',
  '/mission/1',
  '/report/extra',
  '/a/b/c',
  '/%ED%95%9C',
  '/archetypes',
  '/index.html',
]

const NOT_FOUND_HEADING = '페이지를 찾을 수 없음'

afterEach(cleanup)

describe('router', () => {
  // Feature: arcana-main-site, Property 1: 정의된 경로는 해당 페이지를 렌더링
  // Feature: arcana-main-site, Property 8: document.title은 "{페이지명} - ARCANA"
  // **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.10**
  it.each(DEFINED)('%s 는 해당 페이지와 제목을 보여 준다', (path, title, heading) => {
    const router = renderAt(path)
    expect(
      screen.getByRole('heading', { level: 1, name: heading }),
    ).toBeTruthy()
    expect(screen.queryByText(NOT_FOUND_HEADING)).toBeNull()
    expect(document.title).toBe(formatTitle(title))
    expect(router.state.location.pathname).toBe(path)
  })

  // Feature: arcana-main-site, Property 2: 정의되지 않은 경로는 NotFound를 보여 주고 주소를 유지
  // **Validates: Requirements 4.6, 4.7**
  it.each(UNDEFINED)('%s 는 NotFound를 보여 주고 주소를 유지한다', (path) => {
    const router = renderAt(path)
    expect(
      screen.getByRole('heading', { level: 1, name: NOT_FOUND_HEADING }),
    ).toBeTruthy()
    expect(router.state.location.pathname).toBe(path)
    expect(document.title).toBe(formatTitle(NOT_FOUND_TITLE))
  })

  it('끝 슬래시만 다른 /archetype/ 은 같은 페이지로 연결한다', () => {
    const router = renderAt('/archetype/')
    expect(
      screen.getByRole('heading', { level: 1, name: '나의 운명 아키타입' }),
    ).toBeTruthy()
    expect(document.title).toBe(formatTitle('나의 운명 아키타입'))
    expect(router.state.location.pathname).toBe('/archetype/')
  })

  // 경로 대소문자: 정의된 경로는 caseSensitive 라우트이므로 대소문자가 다른 주소는
  // 같은 페이지로 연결되지 않고 NotFound를 보여 준다. 주소창 경로는 입력한 그대로 유지된다.
  it.each(['/Archetype', '/Mission', '/Report', '/Fortune', '/ARCHETYPE', '/aRcHeTyPe'])(
    '%s 는 NotFound를 보여 주고 pathname을 그대로 유지한다',
    (path) => {
      const router = renderAt(path)

      expect(
        screen.getByRole('heading', { level: 1, name: NOT_FOUND_HEADING }),
      ).toBeTruthy()
      expect(router.state.location.pathname).toBe(path)
      expect(document.title).toBe(formatTitle(NOT_FOUND_TITLE))
      for (const key of FEATURE_ORDER) {
        expect(
          screen.queryByRole('heading', {
            level: 1,
            name: FEATURES[key].pageTitle,
          }),
        ).toBeNull()
      }
    },
  )

  it('소문자 기능 경로는 대소문자 구분 이후에도 정상 페이지를 보여 준다', () => {
    for (const key of FEATURE_ORDER) {
      const { path, pageTitle } = FEATURES[key]
      const router = renderAt(path)

      expect(
        screen.getByRole('heading', { level: 1, name: pageTitle }),
      ).toBeTruthy()
      expect(router.state.location.pathname).toBe(path)
      expect(document.title).toBe(`${pageTitle} - ARCANA`)
      cleanup()
    }
  })
  // **Validates: Requirements 4.9**
  it('링크로 이동한 뒤 뒤로 가기와 앞으로 가기가 이전과 다음 페이지를 보여 준다', async () => {
    const user = userEvent.setup()
    const router = renderAt('/')
    await user.click(screen.getAllByRole('link', { name: '오늘의 운명 미션' })[0])
    expect(router.state.location.pathname).toBe('/mission')
    expect(
      screen.getByRole('heading', { level: 1, name: '오늘의 운명 미션' }),
    ).toBeTruthy()
    expect(document.title).toBe(formatTitle('오늘의 운명 미션'))

    await act(async () => {
      await router.navigate(-1)
    })
    expect(router.state.location.pathname).toBe('/')
    expect(
      screen.getByRole('heading', { level: 1, name: 'ARCANA' }),
    ).toBeTruthy()
    expect(document.title).toBe(formatTitle(MAIN_ROUTE.title))

    await act(async () => {
      await router.navigate(1)
    })
    expect(router.state.location.pathname).toBe('/mission')
    expect(
      screen.getByRole('heading', { level: 1, name: '오늘의 운명 미션' }),
    ).toBeTruthy()
    expect(document.title).toBe(formatTitle('오늘의 운명 미션'))
  })

  it('NotFound의 메인으로 돌아가기 링크는 /로 이동한다', async () => {
    const user = userEvent.setup()
    const router = renderAt('/unknown')
    const link = screen.getByRole('link', { name: '메인으로 돌아가기' })
    expect(link.getAttribute('href')).toBe('/')
    await user.click(link)
    expect(router.state.location.pathname).toBe('/')
    expect(
      screen.getByRole('heading', { level: 1, name: 'ARCANA' }),
    ).toBeTruthy()
    expect(document.title).toBe(formatTitle(MAIN_ROUTE.title))
  })
})
