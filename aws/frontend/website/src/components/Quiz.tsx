import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import type { QuizAnswer, QuizQuestion } from '../types';
import { Master } from './Master';

interface Props {
  sid: string;
  first: QuizQuestion;
  onFinish: (result: NonNullable<QuizAnswer['result']>) => void;
  onError: (e: unknown) => void;
}

export function Quiz({ sid, first, onFinish, onError }: Props) {
  const [q, setQ] = useState(first);
  const [answered, setAnswered] = useState<(QuizAnswer & { choice: number | null }) | null>(null);
  const [leftMs, setLeftMs] = useState(first.limit_ms);
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const submit = useCallback(
    async (choice: number | null) => {
      if (busy.current) return;
      busy.current = true;
      try {
        const r = await api.quizAnswer(sid, choice);
        setAnswered({ ...r, choice });
      } catch (e) {
        onError(e);
      } finally {
        busy.current = false;
      }
    },
    [sid, onError],
  );

  // 문제마다 제한 시간 타이머. 답하면 멈추고, 시간이 다 되면 null(시간 초과)로 제출한다.
  useEffect(() => {
    if (answered) return;
    const limit = q.limit_ms;
    const deadline = performance.now() + limit;
    setLeftMs(limit);
    const id = setInterval(() => {
      const left = Math.max(0, deadline - performance.now());
      setLeftMs(left);
      if (left <= 0) {
        clearInterval(id);
        void submit(null);
      }
    }, 100);
    return () => clearInterval(id);
  }, [q, answered, submit]);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [q.i]);

  const next = async () => {
    if (!answered || busy.current) return;
    if (answered.done && answered.result) {
      onFinish(answered.result);
      return;
    }
    busy.current = true;
    try {
      const nq = await api.quizNext(sid);
      setAnswered(null);
      setQ(nq);
    } catch (e) {
      onError(e);
    } finally {
      busy.current = false;
    }
  };

  const done = !!answered;
  const low = leftMs <= 1000;

  return (
    <div>
      <div className="text-xs tracking-widest text-gold">
        QUESTION {String(q.i + 1).padStart(2, '0')} / {q.total}
      </div>
      <div className="my-3 flex gap-1" aria-hidden="true">
        {Array.from({ length: q.total }, (_, i) => (
          <span key={i} className={`h-1.5 flex-1 rounded ${i < q.i || (i === q.i && done) ? 'bg-gold' : i === q.i ? 'bg-gold/50' : 'bg-line'}`} />
        ))}
      </div>
      <div role="timer" aria-live="off" className="mb-4 flex items-center gap-2">
        <span className="h-2 flex-1 overflow-hidden rounded bg-line" aria-hidden="true">
          <i className={`block h-full origin-left ${low ? 'bg-bad' : 'bg-gold'}`} style={{ transform: `scaleX(${done ? 0 : leftMs / q.limit_ms})` }} />
        </span>
        <b className="w-6 text-right tabular-nums">{done ? '–' : Math.ceil(leftMs / 1000)}</b>
        <small className="text-mute">초</small>
      </div>

      <h3 ref={heading} tabIndex={-1} className="mb-4 text-xl font-bold leading-snug outline-none">
        {q.q}
      </h3>

      <div className="grid gap-2 sm:grid-cols-2">
        {q.choices.map((c, j) => {
          const state = done && j === answered.answer ? 'border-ok bg-ok/15' : done && j === answered.choice ? 'border-bad bg-bad/15' : 'border-line bg-panel hover:border-gold';
          return (
            <button key={j} type="button" disabled={done} onClick={() => void submit(j)} className={`rounded-lg border px-4 py-3 text-left transition disabled:cursor-default ${state}`}>
              <span className="mr-2 font-bold text-gold">{'ABCD'[j]}.</span>
              {c}
            </button>
          );
        })}
      </div>

      {answered && (
        <>
          <Master>
            {answered.correct ? (
              <strong className="text-ok">정답. 뭐야, 좀 치는데?</strong>
            ) : answered.timed_out ? (
              <strong className="text-bad">시간 초과. 3초 안에 못 풀면 오답 처리다.</strong>
            ) : (
              <strong className="text-bad">오답. 출제자의 뇌절을 읽지 못했군.</strong>
            )}
            <br />
            {answered.explain}
          </Master>
          <div className="text-right">
            <button type="button" onClick={() => void next()} className="rounded-full bg-gold px-6 py-2 font-bold text-ink hover:brightness-110">
              {answered.done ? '최종 티어 공개' : '다음 문제'} →
            </button>
          </div>
        </>
      )}
    </div>
  );
}
