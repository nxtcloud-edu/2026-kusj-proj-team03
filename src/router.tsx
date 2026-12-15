import { createBrowserRouter } from 'react-router-dom'
import type { RouteObject } from 'react-router-dom'
import RootLayout from './layouts/RootLayout'
import ArchetypePage from './pages/ArchetypePage'
import FortunePage from './pages/FortunePage'
import MainPage from './pages/MainPage'
import MissionPage from './pages/MissionPage'
import NotFoundPage from './pages/NotFoundPage'
import ReportPage from './pages/ReportPage'
import RouteErrorPage from './pages/RouteErrorPage'
import { FEATURES } from './data/features'
import { MAIN_ROUTE, NOT_FOUND_TITLE } from './routes'

export function createAppRoutes(): RouteObject[] {
  return [
    {
      element: <RootLayout />,
      errorElement: <RouteErrorPage />,
      children: [
        {
          path: MAIN_ROUTE.path,
          caseSensitive: true,
          element: <MainPage />,
          handle: { title: MAIN_ROUTE.title },
        },
        ...(
          [
            ['archetype', <ArchetypePage />],
            ['mission', <MissionPage />],
            ['report', <ReportPage />],
            ['fortune', <FortunePage />],
          ] as const
        ).map(([key, element]) => ({
          path: FEATURES[key].path,
          caseSensitive: true,
          element,
          handle: { title: FEATURES[key].pageTitle },
        })),
        {
          path: '*',
          element: <NotFoundPage />,
          handle: { title: NOT_FOUND_TITLE },
        },
      ],
    },
  ]
}

export const router = createBrowserRouter(createAppRoutes())
