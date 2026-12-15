import { useState } from 'react'
import type { MajorArcanaCard } from '../../backend/shared/tarot/majorArcana'
import { tarotImageUrl } from '../data/tarotImages'

/**
 * 뽑힌 카드의 앞면. `public/tarot/00_Major/`의 카드 이미지 중 이 카드의 이미지 한 장을 보여 주고, 아래에 이름과 키워드를 적는다.
 * 이미지를 불러오지 못하면 번호, 이름, 키워드만 있는 대체 앞면을 보여 준다(결과 해석은 그대로 읽을 수 있다).
 * 그림은 이름과 키워드가 캡션에 있으므로 장식으로 다루고(`alt=""`), 카드 이름은 그림 묶음의 `aria-label`이 알린다.
 */
export default function TarotCard({ card, className = '' }: { card: MajorArcanaCard; className?: string }) {
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)

  return (
    <figure className={`flex w-52 flex-col items-center gap-3 sm:w-60 ${className}`} aria-label={`${card.id}번 ${card.name} 카드`}>
      <div className="surface-archetype relative aspect-[3/5] w-full overflow-hidden rounded-md shadow-xl shadow-deep-navy">
        {failed ? (
          <div className="flex h-full flex-col items-center justify-between p-4 text-center" data-card-fallback="">
            <span className="font-display text-sm tracking-widest text-gold" aria-hidden="true">
              {String(card.id).padStart(2, '0')}
            </span>
            <span className="font-display text-2xl leading-snug font-semibold break-keep text-ivory">{card.name}</span>
            <span className="text-xs text-ivory-muted">{card.keywords.join(' · ')}</span>
          </div>
        ) : (
          <img
            src={tarotImageUrl(card.id)}
            alt=""
            width={1200}
            height={2000}
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => setFailed(true)}
            className={`absolute inset-0 h-full w-full object-cover motion-safe:transition-opacity motion-safe:duration-500 ${loaded ? 'opacity-100' : 'opacity-0'}`}
          />
        )}
      </div>
      <figcaption className="text-center">
        <span className="block font-display text-lg font-semibold break-keep text-ivory">{card.name}</span>
        <ul className="mt-1 flex flex-wrap justify-center gap-x-2 text-xs text-ivory-muted" aria-label="키워드">
          {card.keywords.map((k) => (
            <li key={k}>{k}</li>
          ))}
        </ul>
      </figcaption>
    </figure>
  )
}
