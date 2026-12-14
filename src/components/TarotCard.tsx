import type { MajorArcanaCard } from '../../backend/shared/tarot/majorArcana'

/** 뽑힌 카드를 보여 주는 앞면. 그림 대신 번호, 이름, 키워드를 쓰며 색은 테마 토큰만 쓴다. */
export default function TarotCard({ card, className = '' }: { card: MajorArcanaCard; className?: string }) {
  return (
    <figure
      className={`surface-archetype flex aspect-[2/3] w-44 flex-col items-center justify-between rounded-md p-4 text-center drop-shadow-[0_16px_22px_rgba(0,0,0,0.45)] ${className}`}
      aria-label={`${card.id}번 ${card.name} 카드`}
    >
      <span className="font-display text-sm tracking-widest text-gold" aria-hidden="true">
        {String(card.id).padStart(2, '0')}
      </span>
      <figcaption className="font-display text-2xl leading-snug font-semibold break-keep text-ivory">{card.name}</figcaption>
      <ul className="flex flex-wrap justify-center gap-x-2 text-xs text-ivory-muted" aria-label="키워드">
        {card.keywords.map((k) => (
          <li key={k}>{k}</li>
        ))}
      </ul>
    </figure>
  )
}
