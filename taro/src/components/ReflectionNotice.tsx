import { REFLECTION_NOTICE } from '../data/notice'

/** 점괘와 추천이 자기 성찰을 위한 참고임을 알리는 안내. 색은 `@theme` 토큰 이름으로만 쓴다. */
export default function ReflectionNotice() {
  return (
    <aside aria-label="이용 안내" className="w-full max-w-xl border-l-2 border-gold pl-4">
      <p className="text-sm leading-relaxed text-ivory-muted">{REFLECTION_NOTICE}</p>
    </aside>
  )
}
