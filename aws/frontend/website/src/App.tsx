import { useCallback, useState, useEffect, type ReactNode } from 'react';
import { Classic } from './components/Classic';
import { IntroScreen } from './components/IntroScreen';
import { Master } from './components/Master';
import { Quiz } from './components/Quiz';
import { RankResult } from './components/RankResult';
import { ReadingResult } from './components/ReadingResult';
import { ReadingStage } from './components/ReadingStage';
import { decodeResult } from './services/api';
import { About } from './components/About';
import { ApiError, api } from './services/api';
import type { Character, DrawInfo, QuizAnswer, QuizQuestion, Reading, Topic } from './types';

type RankInfo = NonNullable<QuizAnswer['result']>;

type Screen =
  | { name: 'intro' }
  | { name: 'home' }
  | { name: 'loading'; label: string }
  | { name: 'quiz'; first: QuizQuestion }
  | { name: 'rank' }
  | { name: 'stage'; draw: DrawInfo; again: boolean }
  | { name: 'result'; reading: Reading }
  | { name: 'error'; message: string; expired: boolean };

export default function App() {
  const [page,setPage]=useState(location.hash);
  useEffect(()=>{
    const navigate=()=>{setPage(location.hash);window.scrollTo(0,0);};
    window.addEventListener("hashchange",navigate);
    return ()=>window.removeEventListener("hashchange",navigate);
  },[]);
  if (page==='#classic') return <Classic/>;
  if (page==='#about') return <About/>;
  if (page.startsWith('#r/')) {
    const r=decodeResult(page);
    return <Shell status="TAROT.GG"><Panel>{r ? <ReadingResult reading={r} /> :
      <p role="alert">유효하지 않은 결과 링크입니다.</p>}
      <a className="mt-6 block text-center text-gold" href="./">나도 타로 보기 →</a>
    </Panel></Shell>;
  }
  return <Service/>;
}

function Shell({ status, children, wide = false }: { status: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className="min-h-screen">
      <header className="border-b border-line/60">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <a href="./" className="font-black tracking-widest text-gold">
            TAROT.GG <small className="font-normal text-mute">SEASON 01</small>
          </a>
          <span className="rounded bg-line px-2 py-0.5 text-xs tracking-widest text-mute">{status}</span>
        </div>
      </header>
      <main className={`mx-auto px-4 py-6 ${wide ? 'max-w-5xl' : 'max-w-3xl'}`}>
        {children}
        <p className="mt-4 text-center text-xs text-mute">퀴즈 점수는 실제 지능과 무관하며, 타로 해석은 오락과 자기 성찰을 위한 콘텐츠입니다.</p>
      </main>
    </div>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-line bg-ink-2/80 p-5 shadow-xl sm:p-7">{children}</div>;
}

function Service() {
  const [screen, setScreen] = useState<Screen>({ name: 'intro' });
  const [sid, setSid] = useState<string | null>(null);
  const [rank, setRank] = useState<RankInfo | null>(null);
  const [topic, setTopic] = useState<Topic>('love');
  const [character, setCharacter] = useState<Character | null>(null);

  const fail = useCallback((e: unknown) => {
    const expired = e instanceof ApiError && e.status === 410;
    setScreen({ name: 'error', message: e instanceof Error ? e.message : '요청에 실패했습니다.', expired });
  }, []);

  const start = async () => {
    setScreen({ name: 'loading', label: '문제를 준비하는 중…' });
    try {
      const r = await api.quizStart();
      setSid(r.sid);
      setRank(null);
      setScreen({ name: 'quiz', first: r });
    } catch (e) {
      fail(e);
    }
  };

  const chooseTopic = async (t: Topic, again: boolean) => {
    if (!sid) return;
    setScreen({ name: 'loading', label: '카드를 준비하는 중…' });
    try {
      const draw = await api.draw(sid, t);
      setTopic(t);
      setCharacter(draw.character);
      setScreen({ name: 'stage', draw, again });
    } catch (e) {
      fail(e);
    }
  };

  if (screen.name === 'intro') return <IntroScreen onStart={() => void start()} />;

  if (screen.name === 'stage' && sid && rank) {
    return (
      <Shell status={rank.name} wide>
        <ReadingStage
          key={screen.draw.topic + String(screen.again) + (character?.name ?? '')}
          draw={screen.draw}
          again={screen.again}
          tierName={rank.name}
          tierMsg={rank.msg}
          pick={(n) => api.pick(sid, n)}
          onDone={(reading) => setScreen({ name: 'result', reading })}
          onExit={() => setScreen({ name: 'rank' })}
          onError={fail}
        />
      </Shell>
    );
  }

  return (
    <Shell status={screen.name === 'quiz' ? 'PLACEMENT' : (rank?.name ?? 'UNRANKED')}>
      <Panel>
        {screen.name === 'home' && (
          <div className="text-center">
            <div className="text-xs tracking-widest text-gold">PLACEMENT MATCH</div>
            <h3 className="my-3 text-2xl font-bold">지능 랭크전 배치고사</h3>
            <p>10문제. 6개의 티어. 자존심을 건 한 판.</p>
            <Master>타로를 봐달라고? 좋아. 일단 네가 어디까지 알아들을 수 있는지 확인해 보자.</Master>
            <button type="button" onClick={() => void start()} className="rounded-full bg-gold px-8 py-2.5 font-bold text-ink hover:brightness-110">
              랭크전 시작 →
            </button>
            <p className="mt-4 text-sm text-mute">
              검색 금지. 친구 찬스 금지. 오직 뇌지컬로 승부.
              <br />한 문제당 제한시간 3초.
            </p>
          </div>
        )}
        {screen.name === 'loading' && (
          <p role="status" className="py-10 text-center text-mute">
            {screen.label}
          </p>
        )}
        {screen.name === 'quiz' && sid && (
          <Quiz
            sid={sid}
            first={screen.first}
            onFinish={(r) => {
              setRank(r);
              setScreen({ name: 'rank' });
            }}
            onError={fail}
          />
        )}
        {screen.name === 'rank' && rank && <RankResult result={rank} onTopic={(t) => void chooseTopic(t, false)} onRetry={() => void start()} />}
        {screen.name === 'result' && (
          <ReadingResult
            reading={screen.reading}
            accent={character?.accent}
            characterName={character?.name}
            characterTitle={character?.title}
            onAnother={() => setScreen({ name: 'rank' })}
            onRedraw={() => void chooseTopic(topic, true)}
          />
        )}
        {screen.name === 'error' && (
          <div className="text-center" role="alert">
            <h3 className="mb-2 text-xl font-bold">{screen.expired ? '세션이 만료되었어요' : '앗, 문제가 생겼어요'}</h3>
            <Master>{screen.message}</Master>
            <button type="button" onClick={() => setScreen({ name: 'home' })} className="rounded-full bg-gold px-6 py-2 font-bold text-ink hover:brightness-110">
              처음으로
            </button>
          </div>
        )}
      </Panel>
    </Shell>
  );
}
