interface ArcaneWheelProps {
  className?: string
}

const CENTER = 100

// 바깥 눈금: 바퀴 둘레에 일정한 간격으로 새긴 짧은 선
function ticks(count: number, inner: number, outer: number, every: number) {
  return Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2
    const r2 = i % every === 0 ? outer + 3 : outer
    const x1 = CENTER + inner * Math.sin(angle)
    const y1 = CENTER - inner * Math.cos(angle)
    const x2 = CENTER + r2 * Math.sin(angle)
    const y2 = CENTER - r2 * Math.cos(angle)
    return `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`
  }).join('')
}

const TICKS = ticks(72, 86, 90, 6)

/**
 * 히어로 뒤에 놓는 아르카나 문양: 눈금 바퀴, 겹친 두 사각형, 사방의 금빛 마름모.
 * 순수한 장식이므로 스크린 리더에는 읽히지 않는다.
 */
function ArcaneWheel({ className = '' }: ArcaneWheelProps) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 200 200"
      fill="none"
      strokeWidth="0.6"
      className={className}
    >
      <circle cx="100" cy="100" r="97" className="stroke-ivory-muted/30" />
      <circle cx="100" cy="100" r="86" className="stroke-ivory-muted/20" />
      <path d={TICKS} className="stroke-ivory-muted/35" />
      <circle cx="100" cy="100" r="64" className="stroke-ivory-muted/25" />
      <path d="M100 36L164 100L100 164L36 100Z" className="stroke-ivory-muted/30" />
      <path d="M55 55H145V145H55Z" className="stroke-ivory-muted/30" />
      <circle cx="100" cy="100" r="30" className="stroke-gold/35" />
      <circle cx="100" cy="100" r="2" className="fill-gold/70 stroke-none" />
      {[
        [100, 3],
        [197, 100],
        [100, 197],
        [3, 100],
      ].map(([x, y]) => (
        <path
          key={`${x}-${y}`}
          d={`M${x} ${y - 4}L${x + 4} ${y}L${x} ${y + 4}L${x - 4} ${y}Z`}
          className="fill-gold stroke-none"
        />
      ))}
    </svg>
  )
}

export default ArcaneWheel
