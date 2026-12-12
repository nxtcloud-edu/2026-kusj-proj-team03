import type { ReactNode } from 'react'
import type { CardArtName } from '../data/features'

type CardArtSize = 'sm' | 'lg' | 'xl'

interface CardArtProps {
  name: CardArtName
  label?: string
  size: CardArtSize
  className?: string
}

interface Art {
  viewBox: string
  /** 크기별 너비. 높이는 viewBox 비율에 맡긴다. */
  width: Record<CardArtSize, string>
  body: ReactNode
}

interface BackProps {
  x: number
  y: number
  w: number
  h: number
}

// 뒤집어 놓은 카드: 이중 마름모와 네 귀퉁이 점으로 뒷면 무늬를 만든다.
function CardBack({ x, y, w, h }: BackProps) {
  const cx = x + w / 2
  const cy = y + h / 2
  const dots = [
    [x + 10, y + 10],
    [x + w - 10, y + 10],
    [x + 10, y + h - 10],
    [x + w - 10, y + h - 10],
  ]
  return (
    <>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx="4"
        className="fill-deep-navy stroke-ivory-muted/55"
      />
      <rect
        x={x + 5}
        y={y + 5}
        width={w - 10}
        height={h - 10}
        rx="2"
        className="stroke-ivory-muted/25"
      />
      <path
        d={`M${cx} ${cy - 20}L${cx + 14} ${cy}L${cx} ${cy + 20}L${cx - 14} ${cy}Z`}
        className="stroke-ivory-muted/45"
      />
      <path
        d={`M${cx} ${cy - 11}L${cx + 8} ${cy}L${cx} ${cy + 11}L${cx - 8} ${cy}Z`}
        className="stroke-ivory-muted/30"
      />
      {dots.map(([dx, dy]) => (
        <circle
          key={`${dx}-${dy}`}
          cx={dx}
          cy={dy}
          r="1.2"
          className="fill-ivory-muted/50 stroke-none"
        />
      ))}
    </>
  )
}

const MISSION_TICKS = Array.from(
  { length: 15 },
  (_, i) => `M${14 + i * 12.5} 112v${i % 4 === 0 ? 6 : 3}`,
).join('')

// 오각형 꼭짓점 (다섯 분야)
const FORTUNE_NODES = Array.from({ length: 5 }, (_, i) => {
  const a = (-90 + i * 72) * (Math.PI / 180)
  return [80 + 46 * Math.cos(a), 52 + 46 * Math.sin(a)] as const
})

const ARTS: Record<CardArtName, Art> = {
  // 뒤집힌 두 장 옆에서 한 장이 앞면으로 드러난다: 나를 상징하는 카드의 발견
  archetype: {
    viewBox: '0 0 240 180',
    width: { sm: 'w-32', lg: 'w-full max-w-72 sm:max-w-[22rem]', xl: 'w-full max-w-[22rem]' },
    body: (
      <>
        <g transform="rotate(-12 52 112)">
          <CardBack x={18} y={46} w={68} h={102} />
        </g>
        <g transform="rotate(-3 112 96)">
          <CardBack x={76} y={34} w={72} h={108} />
        </g>
        <g transform="rotate(5 178 76)">
          <rect x="132" y="6" width="90" height="136" rx="4" className="fill-ivory stroke-gold" />
          <rect x="137" y="11" width="80" height="126" rx="2" className="stroke-gold/45" strokeWidth="0.8" />
          <path d="M177 14l2.5 3.5-2.5 3.5-2.5-3.5Z" className="fill-gold stroke-none" />
          <path d="M144 128V64a33 33 0 0 1 66 0V128Z" className="fill-deep-navy stroke-none" />
          <path d="M150 124V64a27 27 0 0 1 54 0V124" className="stroke-gold/55" strokeWidth="0.8" />
          <path d="M144 128V108C160 98 182 104 210 92V128Z" className="fill-dark-purple stroke-none" />
          <path d="M180 40a14 14 0 1 0 9 25a11 11 0 1 1-9-25z" className="fill-gold stroke-none" />
          <path d="M198 76l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" className="fill-gold stroke-none" />
          <circle cx="160" cy="56" r="1.3" className="fill-ivory stroke-none" />
          <circle cx="166" cy="82" r="1" className="fill-ivory/70 stroke-none" />
          <circle cx="196" cy="52" r="1" className="fill-ivory/70 stroke-none" />
          <path d="M156 135H198" className="stroke-deep-navy/50" strokeWidth="1" />
        </g>
        {/* 드러난 카드 둘레에서만 반짝이는 별 */}
        <path d="M120 22l1.8 4.2 4.2 1.8-4.2 1.8-1.8 4.2-1.8-4.2-4.2-1.8 4.2-1.8z" className="fill-gold/80 stroke-none" />
        <path d="M232 148l1.4 3.2 3.2 1.4-3.2 1.4-1.4 3.2-1.4-3.2-3.2-1.4 3.2-1.4z" className="fill-ivory/70 stroke-none" />
      </>
    ),
  },
  // 나침반과 점선 궤적, 한 칸씩 오르는 계단: 오늘의 한 걸음과 방향
  mission: {
    viewBox: '0 0 200 120',
    width: { sm: 'w-28', lg: 'w-full max-w-sm', xl: 'w-full max-w-sm' },
    body: (
      <>
        {/* 나침반 */}
        <circle cx="26" cy="26" r="15" className="stroke-ivory-muted/50" />
        <circle cx="26" cy="26" r="10.5" className="stroke-ivory-muted/25" strokeWidth="0.8" />
        <path d="M26 11v3M26 38v3M11 26h3M38 26h3" className="stroke-ivory-muted/50" strokeWidth="1" />
        <path d="M26 13L29.5 26H22.5Z" className="fill-gold stroke-none" />
        <path d="M22.5 26H29.5L26 39Z" className="fill-ivory-muted/40 stroke-none" />
        {/* 계단과 눈금 */}
        <path d="M4 112H196" className="stroke-ivory-muted/40" />
        <path d={MISSION_TICKS} className="stroke-ivory-muted/30" strokeWidth="1" />
        <rect x="10" y="88" width="40" height="24" className="fill-dark-purple stroke-ivory-muted/60" />
        <rect x="54" y="70" width="40" height="42" className="fill-dark-purple stroke-ivory-muted/60" />
        <rect x="98" y="52" width="40" height="60" className="fill-dark-purple stroke-ivory-muted/60" />
        <rect x="142" y="34" width="44" height="78" className="fill-dark-purple stroke-ivory-muted/60" />
        {/* 지나온 걸음, 오늘의 걸음, 도착점으로 이어지는 점선 */}
        <path d="M37 77L67 66M81 60L111 49M125 43L151 32" className="stroke-gold/70" strokeDasharray="2.5 3" />
        <path d="M147 28l7 3-5 5" className="stroke-gold" strokeWidth="1.2" />
        <circle cx="30" cy="80" r="6" className="fill-gold stroke-none" />
        <path d="M27 80l2.2 2.2 4-4.4" className="stroke-deep-navy" strokeWidth="1.8" />
        <circle cx="74" cy="62" r="6" className="fill-gold stroke-none" />
        <path d="M71 62l2.2 2.2 4-4.4" className="stroke-deep-navy" strokeWidth="1.8" />
        <circle cx="118" cy="44" r="6" className="stroke-gold" strokeDasharray="2 2.5" />
        <circle cx="118" cy="44" r="1.6" className="fill-gold stroke-none" />
        <rect x="153" y="4" width="22" height="30" rx="2" className="fill-deep-navy stroke-gold" />
        <path d="M164 12l5 7-5 7-5-7Z" className="fill-gold stroke-none" />
      </>
    ),
  },
  // 지난 페이지의 점검 목록에서 다음 목표 과녁으로 이어지는 점선: 기록, 회고, 계획
  report: {
    viewBox: '0 0 160 130',
    width: { sm: 'w-28 sm:w-36', lg: 'w-40 sm:w-48', xl: 'w-40 sm:w-48' },
    body: (
      <>
        <rect x="6" y="34" width="62" height="88" rx="2" className="fill-dark-purple stroke-ivory-muted/60" />
        <rect x="13" y="44" width="5" height="5" className="fill-gold/80 stroke-none" />
        <rect x="13" y="56" width="5" height="5" className="fill-gold/80 stroke-none" />
        <rect x="13" y="68" width="5" height="5" className="stroke-ivory-muted/50" strokeWidth="1" />
        <rect x="13" y="80" width="5" height="5" className="stroke-ivory-muted/50" strokeWidth="1" />
        <path d="M24 47H58M24 59H58M24 71H50M24 83H54" className="stroke-ivory-muted/40" />
        <path d="M13 108H40" className="stroke-ivory-muted/30" strokeWidth="1" />
        <rect x="74" y="12" width="80" height="100" rx="2" className="fill-deep-navy stroke-ivory-muted" />
        <path d="M140 12V34L145 30L150 34V12Z" className="fill-gold stroke-none" />
        <circle cx="114" cy="56" r="26" className="stroke-gold/35" />
        <circle cx="114" cy="56" r="17" className="stroke-gold" />
        <circle cx="114" cy="56" r="6" className="fill-gold stroke-none" />
        <path d="M114 24v6M114 82v6M82 56h6M140 56h6" className="stroke-gold/60" strokeWidth="1" />
        <path d="M84 98H144M84 105H122" className="stroke-ivory-muted/40" />
        <path
          d="M46 28C56 6 86 2 96 24"
          className="stroke-gold"
          strokeDasharray="2 4"
        />
      </>
    ),
  },
  // 오각형 꼭짓점의 다섯 분야 위에 서로 다른 세 장: 하나씩 골라 살펴보기
  fortune: {
    viewBox: '0 0 160 100',
    width: { sm: 'w-32 sm:w-40', lg: 'w-40 sm:w-48', xl: 'w-40 sm:w-48' },
    body: (
      <>
        <circle cx="80" cy="52" r="46" className="stroke-ivory-muted/25" strokeWidth="0.8" />
        {FORTUNE_NODES.map(([x, y]) => (
          <circle
            key={`${x}-${y}`}
            cx={x}
            cy={y}
            r="2.2"
            className="fill-gold stroke-none"
          />
        ))}
        <g transform="rotate(-8 28 66)">
          <rect x="10" y="38" width="36" height="54" rx="3" className="fill-dark-purple stroke-ivory-muted/70" />
          <circle cx="28" cy="58" r="7" className="stroke-gold" />
          <circle cx="28" cy="58" r="2" className="fill-gold stroke-none" />
        </g>
        <rect x="46" y="10" width="48" height="76" rx="3" className="fill-deep-navy stroke-gold" />
        <rect x="50" y="14" width="40" height="68" rx="1.5" className="stroke-gold/35" strokeWidth="0.8" />
        <path d="M70 32l12 16-12 16-12-16Z" className="fill-gold stroke-none" />
        <g transform="rotate(10 118 62)">
          <rect x="98" y="28" width="44" height="66" rx="3" className="fill-dark-purple stroke-ivory-muted/70" />
          <path d="M116 46a9 9 0 1 0 5 16a7 7 0 1 1-5-16z" className="fill-ivory stroke-none" />
        </g>
      </>
    ),
  },
  // 히어로 큰 카드: 겹친 마름모와 네 귀퉁이의 작은 마름모
  'intro-1': {
    viewBox: '0 0 120 180',
    width: { sm: 'w-16', lg: 'w-32', xl: 'w-36 min-[400px]:w-40 sm:w-48 lg:w-56' },
    body: (
      <>
        <rect x="3" y="3" width="114" height="174" rx="5" className="fill-dark-purple stroke-ivory-muted/60" />
        <rect x="11" y="11" width="98" height="158" rx="2" className="stroke-gold/50" strokeWidth="1" />
        {[
          [18, 18],
          [102, 18],
          [18, 162],
          [102, 162],
        ].map(([x, y]) => (
          <path
            key={`${x}-${y}`}
            d={`M${x} ${y - 3}L${x + 3} ${y}L${x} ${y + 3}L${x - 3} ${y}Z`}
            className="fill-gold/80 stroke-none"
          />
        ))}
        <path d="M60 38L100 92L60 146L20 92Z" className="fill-deep-navy stroke-gold" />
        <path d="M60 48L92 92L60 136L28 92Z" className="stroke-gold/40" strokeWidth="1" />
        <path d="M60 64L80 92L60 120L40 92Z" className="fill-gold stroke-none" />
        <circle cx="60" cy="92" r="3.5" className="fill-deep-navy stroke-none" />
        <circle cx="60" cy="38" r="1.8" className="fill-gold stroke-none" />
        <circle cx="60" cy="146" r="1.8" className="fill-gold stroke-none" />
        <path d="M46 161H74" className="stroke-gold/60" strokeWidth="1" />
      </>
    ),
  },
  // 히어로 작은 카드: 앞면이 드러난 태양 문양
  'intro-2': {
    viewBox: '0 0 100 150',
    width: { sm: 'w-14', lg: 'w-24', xl: 'w-24 min-[400px]:w-28 sm:w-32 lg:w-36' },
    body: (
      <>
        <rect x="2" y="2" width="96" height="146" rx="4" className="fill-ivory stroke-none" />
        <rect x="7" y="7" width="86" height="136" rx="2" className="stroke-deep-navy/30" strokeWidth="0.8" />
        <circle cx="50" cy="66" r="29" className="stroke-deep-navy/35" strokeDasharray="1.5 3" strokeWidth="1" />
        <circle cx="50" cy="66" r="22" className="fill-deep-navy stroke-none" />
        <circle cx="50" cy="66" r="9" className="fill-gold stroke-none" />
        <path
          d="M50 22V32M50 100V110M14 66H24M76 66H86M24 40l7 7M76 40l-7 7M24 92l7-7M76 92l-7-7"
          className="stroke-deep-navy"
          strokeWidth="2"
        />
        <path d="M18 128H62M18 135H42" className="stroke-deep-navy/40" />
      </>
    ),
  },
}

function CardArt({ name, label, size, className = '' }: CardArtProps) {
  const art = Object.hasOwn(ARTS, name) ? ARTS[name] : undefined
  const hasLabel = Boolean(art && label)
  const classes = `h-auto ${art?.width[size] ?? 'w-16'} shrink-0 overflow-visible ${className}`

  return (
    <svg
      {...(hasLabel
        ? { role: 'img', 'aria-label': label }
        : { 'aria-hidden': true })}
      focusable="false"
      data-size={size}
      viewBox={art?.viewBox ?? '0 0 120 180'}
      fill="none"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={classes}
    >
      {art?.body}
    </svg>
  )
}

export default CardArt
