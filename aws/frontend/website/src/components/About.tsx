import { characterPublic, TOPICS } from '../rules';
import type { Topic } from '../types';
export function About() {
  return <main className="mx-auto max-w-3xl px-5 py-8 text-cream">
    <a href="./" className="font-black tracking-widest text-gold">TAROT.GG</a>
    <h1 className="mt-10 font-serif text-3xl font-bold">오늘은 누구에게 물어볼까요?</h1>
    <p className="mt-4 break-keep leading-7 text-mute">넌센스 퀴즈 열 문제로 나의 티어를 확인하고, 마음에 드는 주제를 골라 보세요. 한 문제에 주어진 시간은 3초예요. 점술가가 카드 아홉 장을 모두 펼치면 한 장을 골라 주세요.</p>
    <div className="my-7 grid grid-cols-2 gap-4 sm:grid-cols-4">
      {(Object.keys(TOPICS) as Topic[]).map(t=>{
        const c=characterPublic(t);
        return <article key={t}>
          <img src={c.image} alt={c.name} className="mb-3 aspect-[4/5] w-full rounded-xl object-cover object-top"/>
          <h2 className="font-bold" style={{color:c.accent}}>{c.name}</h2>
          <p className="mt-1 text-sm">{TOPICS[t].name}</p>
        </article>;
      })}
    </div>
    <p className="text-sm leading-6 text-mute">퀴즈 없이 카드를 뽑고 싶다면 클래식 타로에서 한 장 또는 세 장을 골라 보세요. 카드 해석은 재미와 자기 성찰을 위한 콘텐츠예요.</p>
    <p className="mt-4 text-sm leading-6 text-mute">이 페이지는 브라우저에서 직접 채점하고 카드를 해석해요. 결과 링크를 공유하면 상대방에게 점수와 주제, 선택한 카드가 보여요.</p>
    <nav className="mt-8 flex flex-wrap gap-3">
      <a className="rounded-full bg-gold px-6 py-3 font-bold text-ink" href="./">처음으로</a>
      <a className="rounded-full border border-line px-6 py-3" href="#classic">클래식 타로</a>
    </nav>
  </main>;
}