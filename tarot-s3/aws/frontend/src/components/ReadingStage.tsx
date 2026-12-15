// 비주얼 노벨식 리딩 연출(원본 vn.js를 React로 옮김).
// 흐름: 캐릭터 등장 → 인사 대사 → 카드 섞기 → 9장 펼치기 → 한 장 고르기 → 뒤집기 → 해석 대사
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DrawInfo, Reading } from '../types';
import { TarotCard } from './TarotCard';

interface Props {
  draw: DrawInfo;
  tierName: string;
  tierMsg: string;
  /** 다시 뽑기: 제목 연출과 인사 대사를 생략한다 */
  again: boolean;
  pick: (n: number) => Promise<Reading>;
  onDone: (r: Reading) => void;
  onExit: () => void;
  onError: (e: unknown) => void;
}

const ABORT = Symbol('abort');
const prefersReduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 해석 본문을 대사 크기(약 80자)로 나눈다 */
export function pages(text: string): string[] {
  const parts = text.replace(/\s+/g, ' ').trim().match(/[^.!?。…]+[.!?。…]+["'”’)\]]*\s*|[^.!?。…]+$/g) ?? [text];
  const out: string[] = [];
  for (const p of parts.map((s) => s.trim()).filter(Boolean)) {
    const last = out[out.length - 1];
    if (last !== undefined && `${last} ${p}`.length <= 80) out[out.length - 1] = `${last} ${p}`;
    else out.push(p);
  }
  return out;
}

/** n장을 부채꼴로 놓을 위치: [x(카드 너비 배수), y(%), 회전(도)] */
export function fan(n: number): [number, number, number][] {
  const mid = (n - 1) / 2;
  const step = n <= 3 ? 1.25 : n <= 5 ? 0.9 : 0.55;
  const tilt = n <= 3 ? 7 : 5;
  return Array.from({ length: n }, (_, i) => {
    const d = i - mid;
    return [d * step, Math.abs(d) * Math.abs(d) * (n <= 3 ? 0 : 1.6) - (n <= 3 && d === 0 ? 4 : 0), d * tilt];
  });
}

type Phase = 'title' | 'talk' | 'shuffle' | 'deal' | 'choose' | 'chosen';

export function ReadingStage({ draw, tierName, tierMsg, again, pick, onDone, onExit, onError }: Props) {
  const ch = draw.character;
  const [line, setLine] = useState('');
  const [showNext, setShowNext] = useState(false);
  const [phase, setPhase] = useState<Phase>(again ? 'talk' : 'title');
  const [chosen, setChosen] = useState<number | null>(null);
  const [charging, setCharging] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [flash, setFlash] = useState(false);
  const [front, setFront] = useState<{ id: number; reversed: boolean } | null>(null);
  const [fast, setFast] = useState(false);

  const fastRef = useRef(false);
  const advanceRef = useRef<(() => void) | null>(null);
  const finishRef = useRef<(() => void) | null>(null);
  const dealtRef = useRef<(() => void) | null>(null);
  const chooseRef = useRef<((i: number) => void) | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cbs = useRef({ pick, onDone, onError });
  cbs.current = { pick, onDone, onError };

  const spots = useMemo(() => fan(draw.count), [draw.count]);
  const dust = useMemo(
    () => Array.from({ length: 16 }, () => ({ left: (Math.random() * 100).toFixed(1), dur: (7 + Math.random() * 7).toFixed(1), delay: (Math.random() * 8).toFixed(1) })),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    let typing: ReturnType<typeof setInterval> | undefined;
    const quick = () => prefersReduced() || fastRef.current;
    const guard = () => {
      if (cancelled) throw ABORT;
    };
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, quick() ? Math.min(ms, 80) : ms)).then(guard);

    /** 대사 한 줄: 타자기 효과로 출력. hold면 클릭/Enter를 기다린다 */
    const say = (text: string, hold = true) =>
      new Promise<void>((resolve, reject) => {
        if (cancelled) return reject(ABORT);
        clearInterval(typing);
        setShowNext(false);
        const chars = [...text];
        let i = 0;
        const finish = () => {
          clearInterval(typing);
          finishRef.current = null;
          setLine(text);
          if (cancelled) return reject(ABORT);
          if (!hold) return resolve();
          setShowNext(true);
          advanceRef.current = () => {
            advanceRef.current = null;
            setShowNext(false);
            resolve();
          };
          if (fastRef.current) setTimeout(() => advanceRef.current?.(), 450);
        };
        if (quick()) return finish();
        setLine('');
        finishRef.current = finish;
        typing = setInterval(() => {
          i += 1;
          setLine(chars.slice(0, i).join(''));
          if (i >= chars.length) finish();
        }, 30);
      });
    const narrate = (text: string) => void say(text, false).catch(() => {});

    (async () => {
      try {
        await sleep(again ? 400 : 1900);
        setPhase('talk');
        if (!again) {
          for (const l of ch.intro) await say(l);
          await say(`${tierName} 티어라고? ${tierMsg}`);
        }
        narrate('그럼 카드를 섞을게. 마음속으로 질문 하나를 떠올려 봐.');
        setPhase('shuffle');
        await sleep(1750);
        await new Promise<void>((resolve) => {
          dealtRef.current = resolve;
          setPhase('deal');
        });
        guard();
        narrate(draw.count > 3 ? '카드를 펼쳤어. 마음이 끌리는 카드를 한 장 골라.' : '세 장이야. 손이 가는 카드를 한 장 골라.');
        setPhase('choose');
        const n = await new Promise<number>((resolve) => {
          chooseRef.current = (i) => {
            chooseRef.current = null;
            resolve(i);
          };
        });
        guard();
        setChosen(n);
        setPhase('chosen');
        const request = cbs.current.pick(n); // 연출과 동시에 서버에 저장 요청
        request.catch(() => {});
        await sleep(700);
        setCharging(true);
        narrate('…카드가 대답하고 있어. 조금만 기다려.');
        const [r] = await Promise.all([request, sleep(1200)]);
        guard();
        setFront({ id: r.card.id, reversed: r.card.reversed });
        await sleep(80);
        setCharging(false);
        setFlipped(true);
        setFlash(true);
        await sleep(1100);
        await say(`${r.card.name}… ${r.card.reversed ? '역방향' : '정방향'}으로 나왔어.`);
        await say(`이 카드가 말하는 건 '${r.card.keywords.split('(')[0]!.trim()}'.`);
        for (const p of pages(r.base_reading)) await say(p);
        await say(`오늘의 승급 퀘스트를 줄게. “${r.quest}”`);
        cbs.current.onDone(r);
      } catch (e) {
        if (e === ABORT) return;
        cbs.current.onError(e);
      }
    })();

    return () => {
      cancelled = true;
      clearInterval(typing);
      advanceRef.current = finishRef.current = chooseRef.current = dealtRef.current = null;
    };
    // 연출은 마운트될 때 한 번만 시작한다(props는 ref로 최신값을 읽는다)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // DOM에 놓인 카드의 실제 애니메이션을 모두 기다린다. 모션 줄이기에서는 바로 선택할 수 있다.
  useEffect(() => {
    if (phase !== 'deal') return;
    let active = true;
    const cards = stageRef.current?.querySelectorAll<HTMLButtonElement>('[data-pick]') ?? [];
    const done = dealtRef.current;
    const motions = Array.from(cards).flatMap((card) => card.getAnimations?.() ?? []);
    void Promise.allSettled(motions.map((animation) => animation.finished)).then(() => {
      if (!active || !done || dealtRef.current !== done) return;
      dealtRef.current = null;
      done();
    });
    return () => { active = false; };
  }, [phase]);

  useEffect(() => {
    stageRef.current?.focus({ preventScroll: true });
  }, []);

  const advance = () => {
    if (finishRef.current) finishRef.current();
    else advanceRef.current?.();
  };

  return (
    <div
      ref={stageRef}
      tabIndex={-1}
      role="region"
      aria-label="타로 리딩"
      onClick={(e) => {
        const t = e.target as HTMLElement;
        if (t.closest('[data-vn]') || t.closest('[data-pick]')) return;
        advance();
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          advance();
        }
      }}
      className="vn-stage"
      data-phase={phase}
      data-fast={fast}
      style={{ ['--accent' as string]: ch.accent }}
    >
      <div className="vn-scene" aria-hidden="true">
        <img className="vn-backdrop" src={ch.image} alt="" />
        <div className="vn-portrait">
          <img src={ch.image} alt="" draggable={false} />
        </div>
      </div>
      <div className="vn-dust" aria-hidden="true">
        {dust.map((d, i) => (
          <i key={i} style={{ left: `${d.left}%`, animationDuration: `${d.dur}s`, animationDelay: `-${d.delay}s` }} />
        ))}
      </div>

      <div className="vn-controls">
        <button
          type="button"
          data-vn="fast"
          aria-pressed={fast}
          onClick={() => {
            fastRef.current = !fastRef.current;
            setFast(fastRef.current);
            if (fastRef.current) advance();
          }}
          className="vn-action"
        >
          빨리 감기 ▸▸
        </button>
        <button type="button" data-vn="exit" onClick={onExit} className="vn-action">
          나가기
        </button>
      </div>

      {phase === 'title' && (
        <div className="vn-title">
          <span>{draw.topic_name}</span>
          <strong>{ch.name}</strong>
          <span>{ch.title}</span>
        </div>
      )}

      <div className="vn-table" aria-busy={phase === 'shuffle' || phase === 'deal'}>
        {(phase === 'talk' || phase === 'shuffle') &&
          Array.from({ length: 7 }, (_, i) => (
            <div key={'stack-' + i} className="vn-card vn-stack" aria-hidden="true"
              style={{ ['--stack' as string]: i - 3 }}>
              <span className="inner"><span className="face"><TarotCard /></span></span>
            </div>
          ))}
        {(phase === 'deal' || phase === 'choose' || phase === 'chosen') &&
          spots.map(([x, y, r], i) => {
            const isChosen = chosen === i;
            const cls = [
              'vn-card',
              phase === 'choose' ? 'choosable' : '',
              isChosen ? 'chosen' : '',
              chosen !== null && !isChosen ? 'gone' : '',
              isChosen && charging ? 'charging' : '',
              isChosen && flipped ? 'flipped' : '',
            ].join(' ');
            return (
              <button
                key={i}
                type="button"
                data-pick={i}
                aria-label={`${i + 1}번 카드 고르기`}
                disabled={phase !== 'choose'}
                onClick={() => chooseRef.current?.(i)}
                className={cls}
                style={{
                  ['--x' as string]: x.toFixed(2),
                  ['--y' as string]: y.toFixed(1),
                  ['--r' as string]: r.toFixed(1) + 'deg',
                  ['--order' as string]: i,
                }}
              >
                <span className="inner">
                  <span className="face">
                    <TarotCard />
                  </span>
                  <span className="face front">{front && isChosen && <TarotCard cardId={front.id} reversed={front.reversed} />}</span>
                </span>
              </button>
            );
          })}
      </div>
      <div className={`pointer-events-none absolute inset-0 z-10 bg-white opacity-0 ${flash ? 'vn-flash go' : 'vn-flash'}`} aria-hidden="true" />

      {phase !== 'title' && (
        <div className="vn-dialog">
          <div className="vn-speaker">
            <b>{ch.name}</b>
            <small>{ch.title}</small>
          </div>
          <p aria-live="polite" aria-atomic="true">{line}</p>
          {showNext && <span className="vn-next" aria-hidden="true">▼</span>}
        </div>
      )}
    </div>
  );
}
