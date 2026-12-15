import { useEffect, useState } from 'react';
import { ApiError, api } from '../services/api';
import type { Reading } from '../types';
import { ReadingResult } from './ReadingResult';

/** /r/{share_id}: 공유 링크로 열었을 때. AI 요청 버튼 없이 결과만 보여 준다(요청 권한은 만든 사람의 세션에만 있다). */
export function SharePage({ shareId }: { shareId: string }) {
  const [reading, setReading] = useState<Reading | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api
      .getReading(shareId)
      .then((r) => alive && setReading(r))
      .catch((e) => alive && setError(e instanceof ApiError && e.status === 404 ? '존재하지 않는 결과입니다.' : e instanceof ApiError ? e.message : '결과를 불러오지 못했습니다.'));
    return () => {
      alive = false;
    };
  }, [shareId]);

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 text-center">
      <a href="/" className="mb-4 inline-block text-lg font-black tracking-widest text-gold">
        TAROT.GG
      </a>
      {error && (
        <p role="alert" className="my-10 text-bad">
          {error}
        </p>
      )}
      {!reading && !error && <p className="my-10 text-mute">결과를 불러오는 중…</p>}
      {reading && (
        <div className="rounded-2xl border border-line bg-ink-2/80 p-5">
          <p className="mb-3 text-sm text-mute">
            {reading.tier.name} · {reading.tier.title} · {reading.score}/10
          </p>
          <ReadingResult reading={reading} sid={null} onChange={(patch) => setReading((r) => (r ? { ...r, ...patch } : r))} />
        </div>
      )}
      <a href="/" className="mt-6 inline-block rounded-full bg-gold px-6 py-2.5 font-bold text-ink hover:brightness-110">
        나도 티어 확인하기 →
      </a>
      <p className="mt-6 text-xs text-mute">오락과 자기 성찰을 위한 콘텐츠입니다. 실제 미래를 예측하지 않으며 지능과 무관합니다.</p>
    </main>
  );
}
