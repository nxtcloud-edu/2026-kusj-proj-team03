import { createBrowserRouter } from 'react-router-dom'
import type { RouteObject } from 'react-router-dom'
import { FEATURE_ORDER, FEATURES } from './data/features'
import RootLayout from './layouts/RootLayout'
import MainPage from './pages/MainPage'
import NotFoundPage from './pages/NotFoundPage'
import PlaceholderPage from './pages/PlaceholderPage'
import RouteErrorPage from './pages/RouteErrorPage'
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
        ...FEATURE_ORDER.map((key) => ({
          path: FEATURES[key].path,
          caseSensitive: true,
          element: <PlaceholderPage featureKey={key} />,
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
