import { TIERS, TOPIC_NAMES } from '../tiers';
import type { QuizAnswer, Topic } from '../types';
import { Emblem } from './Emblem';
import { Master } from './Master';

type Result = NonNullable<QuizAnswer['result']>;

export function RankResult({ result, onTopic, onRetry }: { result: Result; onTopic: (t: Topic) => void; onRetry: () => void }) {
  const t = TIERS[result.tier] ?? TIERS[0];
  return (
    <div className="text-center" style={{ ['--tier' as string]: t.color }}>
      <div className="text-xs tracking-widest text-gold">RANK UNLOCKED</div>
      <Emblem color={t.color} index={result.tier} />
      <div className="text-4xl font-black tracking-widest" style={{ color: t.color }}>
        {result.name}
      </div>
      <h3 className="my-2 text-xl font-bold">
        {result.title} · {result.score}/10
      </h3>
      <Master>{result.msg}</Master>
      <h3 className="mb-3 text-lg font-bold">이제 어떤 운명을 봐줄까?</h3>
      <div className="mb-4 grid gap-2 sm:grid-cols-2">
        {(Object.keys(TOPIC_NAMES) as Topic[]).map((id) => (
          <button key={id} type="button" onClick={() => onTopic(id)} className="rounded-lg border border-line bg-panel px-4 py-3 font-bold hover:border-gold">
            {TOPIC_NAMES[id]} →
          </button>
        ))}
      </div>
      <button type="button" onClick={onRetry} className="rounded-full border border-line px-4 py-1.5 text-sm text-mute hover:border-gold hover:text-cream">
        배치고사 다시 보기
      </button>
    </div>
  );
}
