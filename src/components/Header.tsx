import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { FEATURES, FEATURE_ORDER } from '../data/features'
import type { NavItem } from '../data/features'
import { CloseIcon, MenuIcon } from './Icons'
import MobileMenu from './MobileMenu'
import Navigation from './Navigation'

const NAV_ITEMS: NavItem[] = FEATURE_ORDER.map((key) => ({
  path: FEATURES[key].path,
  label: FEATURES[key].navLabel,
}))

function Header() {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)
  const closeMenu = useCallback(() => setIsMobileMenuOpen(false), [])

  return (
    <header className="sticky top-0 z-40 border-b border-ivory/15 bg-deep-navy">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-2 sm:px-6 lg:px-10">
        <Link
          to="/"
          className="inline-flex min-h-11 min-w-11 items-center gap-2.5 self-center font-logo text-2xl font-semibold tracking-[0.26em] text-ivory"
        >
          ARCANA
          <span aria-hidden="true" className="h-2 w-2 rotate-45 bg-gold" />
        </Link>
        <nav aria-label="주요 메뉴">
          <div className="hidden md:block">
            <Navigation items={NAV_ITEMS} />
          </div>
          <button
            type="button"
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-md border border-ivory/35 px-4 text-sm font-bold text-ivory md:hidden"
            aria-expanded={isMobileMenuOpen}
            aria-controls="mobile-menu"
            onClick={() => setIsMobileMenuOpen((open) => !open)}
          >
            {isMobileMenuOpen ? <CloseIcon /> : <MenuIcon />}
            {isMobileMenuOpen ? '메뉴 닫기' : '메뉴 열기'}
          </button>
          <MobileMenu
            items={NAV_ITEMS}
            isOpen={isMobileMenuOpen}
            onClose={closeMenu}
          />
        </nav>
      </div>
    </header>
  )
}

export default Header
