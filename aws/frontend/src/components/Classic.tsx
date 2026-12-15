import { useState } from 'react';
import { api, type ClassicCard } from '../services/api';
import type { Reading } from '../types';
import { AiPanel } from './AiPanel';
import { TarotCard } from './TarotCard';

export function Classic() {
  const [spread, setSpread] = useState<'one' | 'three'>('three');
  const [question, setQuestion] = useState('');
  const [cards, setCards] = useState<ClassicCard[]>([]);
  const [session, setSession] = useState<{sid: string;reading: Reading} | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const draw = async () => {
    if (busy) return;
    setBusy(true); setError(''); setSession(null);
    try {
      const result = await api.classic(spread);
      setCards(result);
      setSession(await api.saveClassic(result, question));
    } catch (e) {
      setError(e instanceof Error ? e.message : '다시 시도해 주세요.');
    } finally { setBusy(false); }
  };
  const labels = spread === 'one' ? ['오늘의 카드'] : ['과거','현재','미래'];
  return <main className="mx-auto max-w-3xl px-5 py-6 text-cream">
    <nav className="flex items-center justify-between border-b border-line pb-5">
      <a className="font-black tracking-widest text-gold" href="/">TAROT.GG</a>
      <a className="text-sm text-cream hover:underline" href="/play">랭크전으로 →</a>
    </nav>
    <header className="mb-6 mt-9 text-center">
      <p className="text-xs tracking-[.28em] text-gold">CLASSIC TAROT</p>
      <h1 className="mt-2 font-serif text-3xl font-bold">클래식 타로</h1>
      <p className="mt-3 text-sm text-mute">오늘의 한 장을 뽑거나 세 장으로 시간의 흐름을 읽어 보세요.</p>
    </header>
    <div className="mx-auto max-w-lg">
      {!cards.length && <><div className="mb-5 flex gap-2 rounded-full border border-line bg-ink p-1">
        {(['one','three'] as const).map(k => <button type="button" key={k} disabled={busy} aria-pressed={spread===k}
          onClick={()=>setSpread(k)} className="flex-1 rounded-full px-3 py-2 text-sm font-bold aria-pressed:bg-gold aria-pressed:text-ink">
          {k==='one'?'한 장 · 오늘':'세 장 · 과거부터 미래까지'}</button>)}
      </div>
      <label htmlFor="question" className="text-sm font-semibold">마음에 담아 둔 질문 <span className="text-mute">(선택)</span></label>
      <textarea id="question" maxLength={300} value={question} disabled={busy} rows={2}
        onChange={e=>setQuestion(e.target.value)} placeholder="새로운 시작을 앞두고 무엇을 돌아보면 좋을까?"
        className="mt-2 w-full rounded-xl border border-line bg-ink-2 p-3 text-sm"/>
      <p className="mt-1 text-xs leading-5 text-mute">질문은 세션에 저장되며 AI 해석을 요청하면 선택한 모델에 전달돼요. 개인정보는 입력하지 마세요.</p></>}
      {cards.length>0 && question && <p className="break-words text-center font-serif text-lg">“{question}”</p>}
    </div>
    <section aria-label="카드 배열" className="mx-auto my-7 flex max-w-xl justify-center gap-3 sm:gap-6">
      {labels.map((label,i)=>{
        const card=cards[i];
        return <article className="min-w-0 max-w-40 flex-1 text-center" key={label}>
          <h2 className="mb-3 text-sm font-bold text-gold">{label}</h2>
          <TarotCard cardId={card?.id} reversed={card?.reversed}/>
          {card && <><p className="mt-3 text-sm font-bold sm:text-base">{card.name}</p>
          <p className="my-1 text-xs text-gold">{card.reversed?'역방향':'정방향'}</p>
          <p className="text-xs leading-relaxed text-mute sm:text-sm">{card.keywords}</p></>}
        </article>;
      })}
    </section>
    {session && <AiPanel reading={session.reading} sid={session.sid} onChange={p=>setSession(old=>
      old && old.sid===session.sid ? {...old,reading:{...old.reading,...p}} : old)} />}
    {error && <p role="alert" className="my-4 text-center text-bad">{error}</p>}
    <div className="py-5 text-center">
      <button type="button" disabled={busy} className="rounded-full bg-gold px-9 py-3 font-bold text-ink hover:brightness-110 disabled:opacity-60"
        onClick={()=>{if(cards.length){ setCards([]); setSession(null); setError(''); } else void draw();}}>
        {busy?'카드를 섞고 있어요…':cards.length?'다시 뽑기':'카드 뽑기'}</button>
      <p className="mt-4 text-xs text-mute">오락과 자기 성찰을 위한 타로입니다.</p>
    </div>
  </main>;
}
