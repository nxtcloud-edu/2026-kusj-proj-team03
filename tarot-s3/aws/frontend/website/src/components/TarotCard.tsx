import { ASSETS } from '../assets';
/** 카드 그림. cardId가 없으면 뒷면. 역방향은 180도 돌려 보여 준다. 비율은 3:5. */
export function TarotCard({ cardId, reversed = false, className = '' }: { cardId?: number; reversed?: boolean; className?: string }) {
  const src = cardId === undefined ? ASSETS + '/card-back.svg' : ASSETS + `/cards/${cardId}.jpg`;
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`aspect-[3/5] w-full rounded-lg object-cover shadow-2xl ${reversed ? 'rotate-180' : ''} ${className}`}
    />
  );
}
