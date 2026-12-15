import { render } from '@testing-library/react'
import { MotionConfig } from 'motion/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { createAppRoutes } from '../../router'

export function renderAt(path: string) {
  const router = createMemoryRouter(createAppRoutes(), { initialEntries: [path] })
  render(
    <MotionConfig reducedMotion="user">
      <RouterProvider router={router} />
    </MotionConfig>,
  )
  return router
}

/**
 * `prefers-reduced-motion` 값을 바꾼다. 켜면 카드 섞기와 펼치기 모션을 건너뛰어 바로 카드를 고를 수 있다.
 * 돌려주는 함수를 호출하면 원래 `matchMedia`로 되돌린다.
 */
export function mockReducedMotion(reduce: boolean): () => void {
  const original = window.matchMedia
  window.matchMedia = ((query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia
  return () => {
    window.matchMedia = original
  }
}
