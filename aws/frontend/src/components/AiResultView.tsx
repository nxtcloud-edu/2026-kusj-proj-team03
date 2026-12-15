import { AI_LABEL } from '../tiers';
import type { AiResult, AiType } from '../types';

export function AiResultView({ result, aiType }: { result: AiResult; aiType: AiType | null }) {
  return (
    <div className="mt-3 rounded-lg border border-gold/40 bg-gold/5 p-4 text-left" data-testid="ai-result">
      <p className="whitespace-pre-line leading-relaxed">{result.reading}</p>
      {result.advice && (
        <p className="mt-3 rounded bg-white/5 px-3 py-2 text-sm">
          <b className="mr-2 text-gold">오늘의 행동</b>
          {result.advice}
        </p>
      )}
      {result.keywords.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="키워드">
          {result.keywords.map((k) => (
            <li key={k} className="rounded-full bg-line px-2.5 py-0.5 text-xs">
              #{k}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-mute">
        {aiType ? AI_LABEL[aiType] : 'AI'} · {result.model}
      </p>
    </div>
  );
}
