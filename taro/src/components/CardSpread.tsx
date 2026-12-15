import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import { computeFanLayout } from '../lib/fanLayout'
import { DECK_CARDS, SHUFFLE_MS, SPREAD_CARD_MS, SPREAD_STAGGER_MS, spreadTotalMs } from './cardSpreadTiming'

/**
 * 뒷면으로 펼친 카드 중 하나를 고르는 화면. 처음에는 카드 덱을 섞는 모션을 보여 주고, 덱 가운데에서
 * 카드가 하나씩 펼쳐진 뒤에 고를 수 있다. `count`장을 같은 모양의 뒷면으로 펼치고, 사용자가 고른 자리(0부터)를
 * `onPick`으로 알린다. 어떤 카드가 어느 자리에 있는지는 이 컴포넌트가 모른다.
 *
 * 배치: 카드는 아치(반원) 모양의 원호 위에 부채꼴로 펼쳐지고, 이웃 카드와 조금씩 겹친다(오른쪽 카드가 위).
 * 위치와 크기는 영역 너비에 맞춰 `lib/fanLayout`이 계산한다(넓은 화면 1줄, 중간 2줄, 좁은 화면 4줄의 아치).
 *
 * 모션: 섞기(덱이 좌우로 갈라졌다 합쳐짐) → 펼치기(덱 가운데에서 제자리로) → 선택(고른 카드가 바깥쪽으로 튀어 오름).
 * `prefers-reduced-motion: reduce`이면 섞기와 펼치기를 건너뛰고 바로 고를 수 있으며, 고른 카드는 움직임 없이 올라온 상태만 보인다.
 *
 * 접근성: 카드는 실제 버튼이고 이름은 "N번째 카드"뿐이다(카드의 정체를 드러내지 않는다). 섞고 펼치는 동안은 비활성이며
 * 상태 문구가 읽힌다. 탭 이동 지점은 하나이며 방향키, Home, End로 카드 사이를 옮기고 Enter나 Space로 고른다.
 * 고른 뒤에는 고른 카드만 눌린 상태로 남고 나머지는 비활성이 된다.
 */

type Phase = 'shuffling' | 'spreading' | 'ready'

/** 영역 너비를 아직 모를 때(첫 그리기 직전, 측정 불가 환경) 쓰는 너비 */
const FALLBACK_WIDTH = 1000

const BACK_PATTERN =
  'repeating-linear-gradient(45deg, color-mix(in srgb, var(--color-gold) 20%, transparent) 0 2px, transparent 2px 9px)'

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function CardBackFace() {
  return (
    <span aria-hidden="true" className="surface-archetype absolute inset-0 overflow-hidden rounded-md shadow-lg shadow-deep-navy">
      <span className="absolute inset-0" style={{ backgroundImage: BACK_PATTERN }} />
      <span className="absolute inset-[7%] rounded-sm border border-gold/50" />
      <span className="absolute inset-0 flex items-center justify-center">
        <svg viewBox="0 0 48 48" className="w-[42%] text-gold" fill="none" stroke="currentColor" strokeWidth="1.3">
          <circle cx="24" cy="24" r="9" />
          <path d="M24 3 L28 20 L45 24 L28 28 L24 45 L20 28 L3 24 L20 20 Z" />
        </svg>
      </span>
    </span>
  )
}

export default function CardSpread({
  count,
  picked,
  onPick,
  labelledBy,
}: {
  count: number
  /** 고른 자리. 아직 고르지 않았으면 `null` */
  picked: number | null
  onPick: (index: number) => void
  /** 안내 문구 요소의 id. 카드 묶음의 이름으로 쓴다 */
  labelledBy: string
}) {
  // 다시 섞을 때는 부모가 `key`를 바꿔 이 컴포넌트를 새로 만든다. 그러면 섞기부터 다시 시작한다.
  const [phase, setPhase] = useState<Phase>(() => (prefersReducedMotion() ? 'ready' : 'shuffling'))
  const [focusIndex, setFocusIndex] = useState(0)
  const [measured, setMeasured] = useState(0)
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  const frame = useRef<HTMLDivElement>(null)

  // 영역 너비를 재서 배치를 정한다. 화면 크기가 바뀌면 다시 계산한다.
  useLayoutEffect(() => {
    const el = frame.current
    if (!el) return
    const read = () => setMeasured(el.getBoundingClientRect().width)
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const layout = useMemo(() => computeFanLayout(count, measured > 0 ? measured : FALLBACK_WIDTH), [count, measured])

  useEffect(() => {
    if (phase === 'ready') return
    const wait = phase === 'shuffling' ? SHUFFLE_MS : spreadTotalMs(count)
    const timer = setTimeout(() => setPhase(phase === 'shuffling' ? 'spreading' : 'ready'), wait)
    return () => clearTimeout(timer)
  }, [phase, count])

  // 펼치기: 각 카드를 덱이 있던 자리(영역 가운데)에서 제자리로 움직인다. 위치는 `translate`, 기울기는 `rotate`,
  // 크기는 `scale` 속성을 쓰므로 카드의 최종 기울기와 호버 등의 `transform`과 겹치지 않는다.
  useLayoutEffect(() => {
    if (phase !== 'spreading' || !frame.current) return
    const box = frame.current.getBoundingClientRect()
    const cx = box.left + box.width / 2
    const cy = box.top + layout.height * 0.55
    buttons.current.forEach((el, i) => {
      if (!el || typeof el.animate !== 'function') return
      const r = el.getBoundingClientRect()
      const dx = cx - (r.left + r.width / 2)
      const dy = cy - (r.top + r.height / 2)
      el.animate(
        [
          { translate: `${dx}px ${dy}px`, rotate: `${i % 2 === 0 ? -7 : 7}deg`, scale: 0.9 },
          { translate: '0px 0px', rotate: `${layout.cards[i]?.angle ?? 0}deg`, scale: 1 },
        ],
        { duration: SPREAD_CARD_MS, delay: i * SPREAD_STAGGER_MS, easing: 'cubic-bezier(0.22, 0.8, 0.3, 1)', fill: 'backwards' },
      )
    })
  }, [phase, layout])

  const ready = phase === 'ready'

  function move(to: number) {
    const next = Math.max(0, Math.min(count - 1, to))
    setFocusIndex(next)
    buttons.current[next]?.focus()
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!ready || picked !== null) return
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        e.preventDefault()
        move(index + 1)
        break
      case 'ArrowLeft':
      case 'ArrowUp':
        e.preventDefault()
        move(index - 1)
        break
      case 'Home':
        e.preventDefault()
        move(0)
        break
      case 'End':
        e.preventDefault()
        move(count - 1)
        break
    }
  }

  const status = phase === 'shuffling' ? '카드를 섞고 있어요…' : phase === 'spreading' ? '카드를 펼치고 있어요…' : picked === null ? '카드를 모두 펼쳤어요.' : ''

  return (
    <div>
      <p role="status" aria-live="polite" className="mb-2 min-h-6 text-sm text-ivory-muted">
        {status}
      </p>
      <div ref={frame} className="relative w-full" style={{ height: layout.height }}>
        <div role="group" aria-labelledby={labelledBy} aria-busy={!ready} className="absolute inset-0">
          {phase === 'shuffling' && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute z-40 -translate-x-1/2 -translate-y-1/2"
              style={{ left: layout.width / 2, top: layout.height * 0.55, width: layout.cardWidth }}
              data-deck=""
            >
              <div className="relative w-full" style={{ height: layout.cardHeight }}>
                {Array.from({ length: DECK_CARDS }, (_, i) => (
                  <span
                    key={i}
                    className={`deck-card absolute inset-0 ${i % 2 === 0 ? 'deck-card-left' : 'deck-card-right'}`}
                    style={{ animationDelay: `${i * 40}ms` }}
                  >
                    <CardBackFace />
                  </span>
                ))}
              </div>
            </div>
          )}

          {layout.cards.map((place, i) => {
            const chosen = picked === i
            const dimmed = picked !== null && !chosen
            const interactive = ready && picked === null
            return (
              <button
                key={i}
                ref={(el) => {
                  buttons.current[i] = el
                }}
                type="button"
                tabIndex={interactive ? (i === focusIndex ? 0 : -1) : chosen ? 0 : -1}
                disabled={!ready || dimmed}
                aria-pressed={picked === null ? undefined : chosen}
                aria-label={chosen ? `${i + 1}번째 카드, 선택함` : `${i + 1}번째 카드`}
                onFocus={() => setFocusIndex(i)}
                onKeyDown={(e) => onKeyDown(e, i)}
                onClick={() => {
                  if (interactive) onPick(i)
                }}
                style={
                  {
                    left: place.x,
                    top: place.y,
                    width: layout.cardWidth,
                    height: layout.cardHeight,
                    rotate: `${place.angle}deg`,
                    zIndex: chosen ? 30 : i + 1,
                  } as CSSProperties
                }
                className={[
                  'absolute rounded-md',
                  phase === 'shuffling' ? 'invisible' : '',
                  'motion-safe:transition-[transform,opacity] motion-safe:duration-200',
                  interactive
                    ? 'cursor-pointer hover:!z-[40] focus-visible:!z-[40] motion-safe:hover:[transform:translateY(-0.9rem)] motion-safe:focus-visible:[transform:translateY(-0.9rem)]'
                    : '',
                  chosen ? 'card-chosen ring-2 ring-gold ring-offset-2 ring-offset-deep-navy' : '',
                  dimmed ? 'opacity-40' : '',
                  'focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold',
                ].join(' ')}
              >
                <CardBackFace />
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
