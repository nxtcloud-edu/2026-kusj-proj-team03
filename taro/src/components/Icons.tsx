interface IconProps {
  className?: string
}

const BASE = {
  'aria-hidden': true,
  focusable: false,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'square',
  strokeLinejoin: 'miter',
} as const

export function ArrowRightIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg {...BASE} viewBox="0 0 24 24" className={className}>
      <path d="M3 12h17M14 5l7 7-7 7" />
    </svg>
  )
}

export function ArrowDownIcon({ className = 'h-4 w-4' }: IconProps) {
  return (
    <svg {...BASE} viewBox="0 0 24 24" className={className}>
      <path d="M12 3v17M5 14l7 7 7-7" />
    </svg>
  )
}

export function MenuIcon({ className = 'h-5 w-5' }: IconProps) {
  return (
    <svg {...BASE} viewBox="0 0 24 24" className={className}>
      <path d="M3 8h18M3 16h18" />
    </svg>
  )
}

export function CloseIcon({ className = 'h-5 w-5' }: IconProps) {
  return (
    <svg {...BASE} viewBox="0 0 24 24" className={className}>
      <path d="M5 5l14 14M19 5L5 19" />
    </svg>
  )
}
