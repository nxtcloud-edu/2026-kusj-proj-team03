import { NavLink } from 'react-router-dom'
import type { NavItem } from '../data/features'

interface NavigationProps {
  items: NavItem[]
  onNavigate?: () => void
  layout?: 'row' | 'column'
}

function Navigation({ items, onNavigate, layout = 'row' }: NavigationProps) {
  const isColumn = layout === 'column'
  return (
    <ul className={isColumn ? 'flex flex-col' : 'flex items-center gap-1 lg:gap-3'}>
      {items.map((item) => (
        <li
          key={item.path}
          className={isColumn ? 'w-full border-b border-ivory/10 last:border-b-0' : undefined}
        >
          <NavLink
            to={item.path}
            end
            onClick={onNavigate}
            className={({ isActive }) =>
              `inline-flex min-h-11 min-w-11 items-center px-3 transition-colors ${
                isColumn
                  ? 'w-full py-3 font-display text-2xl font-medium'
                  : 'justify-center text-sm font-bold'
              } ${
                isActive
                  ? 'text-ivory underline decoration-gold decoration-2 underline-offset-[10px]'
                  : 'text-ivory-muted hover:text-ivory'
              }`
            }
          >
            {item.label}
          </NavLink>
        </li>
      ))}
    </ul>
  )
}

export default Navigation
