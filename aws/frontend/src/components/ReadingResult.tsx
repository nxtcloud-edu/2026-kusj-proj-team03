import { useState } from 'react';
import { TIERS } from '../tiers';
import type { Reading } from '../types';
import { AiPanel } from './AiPanel';
import { Master } from './Master';
import { TarotCard } from './TarotCard';

interface Props {
  reading: Reading;
  sid: string | null;
  accent?: string;
  characterName?: string;
  characterTitle?: string;
  onChange: (patch: Partial<Reading>) => void;
  onAnother?: () => void;
  onRedraw?: () => void;
}

export function shareText(r: Reading, url: string) {
  const text = r.ai_status === 'completed' && r.ai_result ? r.ai_result.reading : r.base_reading;
  return `TAROT.GG | ${r.tier.name} (${r.score}/10)\n${r.topic_name}: ${r.card.name}\n${text}\n${url}\n너는 무슨 티어냐?`;
}

export function ReadingResult({ reading: r, sid, accent = '#d8b46a', characterName, characterTitle, onChange, onAnother, onRedraw }: Props) {
  const [copyMsg, setCopyMsg] = useState('');
  const [manual, setManual] = useState('');
  const tier = TIERS[r.tier.index] ?? TIERS[0];

  const copy = async () => {
    const value = shareText(r, `${location.origin}/r/${r.share_id}`);
    try {
      if (!navigator.clipboard || !window.isSecureContext) throw new Error('unsupported');
      await navigator.clipboard.writeText(value);
      setCopyMsg('결과와 링크를 복사했습니다. 친구에게 붙여넣어 공유하세요.');
      setManual('');
    } catch {
      setCopyMsg('자동 복사가 지원되지 않습니다. 아래 내용을 직접 복사하세요.');
      setManual(value);
    }
  };

  return (
    <div>
      <div className="text-xs tracking-widest text-gold">
        DESTINY UNLOCKED / <span style={{ color: tier.color }}>{r.tier.name}</span>
      </div>
      <div className="mt-4 grid gap-5 sm:grid-cols-[170px_1fr]">
        <div className="mx-auto w-40 sm:w-full">
          <TarotCard cardId={r.card.id} reversed={r.card.reversed} />
        </div>
        <div className="min-w-0 break-words text-left">
          <h3 className="text-2xl font-bold">{r.card.name}</h3>
          <div className="text-xs tracking-widest text-gold">
            {r.card.reversed ? 'REVERSED' : 'UPRIGHT'} · {r.card.reversed ? '역방향' : '정방향'} · {r.topic_name}
          </div>
          <p className="my-2 text-sm text-mute">{r.card.keywords}</p>
          <div className="rounded-lg bg-white/5 p-3 leading-relaxed">
            <b className="mb-1 block text-xs tracking-widest text-gold">기본 해석</b>
            {r.base_reading}
          </div>
        </div>
      </div>

      <Master name={characterName ? `${characterName}${characterTitle ? ` · ${characterTitle}` : ''}` : 'TAROT MASTER'} accent={accent}>
        {r.master}
      </Master>
      <div className="rounded-lg border border-dashed border-gold/50 px-4 py-3 text-left">
        <b className="mr-2 text-gold">오늘의 승급 퀘스트</b>
        {r.quest}
      </div>

      <AiPanel reading={r} sid={sid} onChange={onChange} />

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => void copy()} className="rounded-full border border-line px-4 py-1.5 text-sm hover:border-gold">
          결과 링크 복사
        </button>
        {onAnother && (
          <button type="button" onClick={onAnother} className="rounded-full border border-line px-4 py-1.5 text-sm hover:border-gold">
            다른 주제
          </button>
        )}
        {onRedraw && (
          <button type="button" onClick={onRedraw} className="rounded-full bg-gold px-4 py-1.5 text-sm font-bold text-ink hover:brightness-110">
            다시 뽑기
          </button>
        )}
      </div>
      <p role="status" className="mt-2 text-right text-xs text-mute">
        {copyMsg}
      </p>
      {manual && <textarea readOnly value={manual} rows={5} onFocus={(e) => e.currentTarget.select()} className="mt-2 w-full rounded border border-line bg-panel p-2 text-sm" aria-label="복사할 결과" />}
    </div>
  );
}
