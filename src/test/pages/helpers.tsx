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
