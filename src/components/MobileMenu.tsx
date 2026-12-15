import { useEffect } from 'react'
import type { NavItem } from '../data/features'
import Navigation from './Navigation'

interface MobileMenuProps {
  items: NavItem[]
  isOpen: boolean
  onClose: () => void
}

function MobileMenu({ items, isOpen, onClose }: MobileMenuProps) {
  useEffect(() => {
    if (!isOpen) return
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  return (
    <div
      id="mobile-menu"
      className="absolute inset-x-0 top-full z-10 border-b border-ivory/15 bg-deep-navy px-4 pb-3 sm:px-6 md:hidden"
    >
      <Navigation items={items} onNavigate={onClose} layout="column" />
    </div>
  )
}

export default MobileMenu
