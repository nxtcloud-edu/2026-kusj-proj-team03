import { useEffect } from 'react'
import { Outlet, ScrollRestoration, useMatches } from 'react-router-dom'
import Footer from '../components/Footer'
import Header from '../components/Header'
import { formatTitle } from '../routes'

function RootLayout() {
  const matches = useMatches()
  const handle = matches[matches.length - 1]?.handle as
    | { title?: string }
    | undefined
  const title = handle?.title

  useEffect(() => {
    if (title) {
      document.title = formatTitle(title)
    }
  }, [title])

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-gold focus:px-5 focus:py-3 focus:font-bold focus:text-deep-navy"
      >
        본문 바로가기
      </a>
      <Header />
      <main id="main" className="flex-1">
        <Outlet />
      </main>
      <Footer />
      <ScrollRestoration />
    </div>
  )
}

export default RootLayout
