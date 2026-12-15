import { FEATURES, FORTUNE_CATEGORIES } from '../data/features'
import EntryCard from './EntryCard'

// 분야마다 하나씩 쓰는 고유한 상징 (장식이며 스크린 리더에는 읽히지 않는다)
const GLYPHS: Record<(typeof FORTUNE_CATEGORIES)[number], string> = {
  연애운:
    'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  금전운: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 7v10M9.5 9.5h4a2 2 0 0 1 0 4h-3a2 2 0 0 0 0 4h4.5',
  학업운:
    'M4 5h7a1 1 0 0 1 1 1v13H5a1 1 0 0 1-1-1zM20 5h-7a1 1 0 0 0-1 1v13h7a1 1 0 0 0 1-1z',
  진로운:
    'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM15.5 8.5L13.5 13.5L8.5 15.5L10.5 10.5z',
  대인관계운:
    'M9 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8zM15 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z',
}

function FortuneEntry() {
  const f = FEATURES.fortune
  return (
    <div id="fortune-entry" className="h-full max-w-full scroll-mt-24">
      <EntryCard
        variant="secondary"
        title={f.entryTitle}
        description={f.entryDescription}
        to={f.path}
        art={f.art}
      >
        <ul className="grid w-full grid-cols-2 gap-2.5 sm:grid-cols-3">
          {FORTUNE_CATEGORIES.map((name) => (
            <li
              key={name}
              className="relative flex flex-col items-center justify-between gap-3 rounded-md border border-gold/30 bg-linear-to-b from-dark-purple to-deep-navy px-2 pt-4 pb-3 text-center font-display text-[0.9375rem] font-bold tracking-[-0.01em] text-ivory shadow-[inset_0_1px_0_color-mix(in_srgb,var(--color-ivory)_12%,transparent)]"
            >
              {/* 작은 타로 카드처럼 보이도록 안쪽에 가는 선을 한 겹 더 두른다 */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-1 rounded-[0.2rem] border border-ivory/10"
              />
              <svg
                aria-hidden="true"
                focusable="false"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="relative h-7 w-7 text-gold"
              >
                <path d={GLYPHS[name]} />
              </svg>
              <span className="relative">{name}</span>
            </li>
          ))}
        </ul>
      </EntryCard>
    </div>
  )
}

export default FortuneEntry
