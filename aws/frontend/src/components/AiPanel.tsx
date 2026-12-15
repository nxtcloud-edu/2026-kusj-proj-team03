import { useState } from 'react';
import { POLL_INTERVAL_MS, useAnalysisPolling } from '../hooks/useAnalysisPolling';
import { ApiError, api } from '../services/api';
import { AI_LABEL } from '../tiers';
import type { AiType, AnalysisStatus, Reading } from '../types';
import { isActive } from '../types';
import { AiResultView } from './AiResultView';
import { AiStatusBadge } from './AiStatusBadge';

interface Props {
  reading: Reading;
  /** 리딩을 만든 세션. 없으면(공유 링크로 본 경우) AI 요청 버튼을 숨긴다. */
  sid: string | null;
  onChange: (patch: Partial<Reading>) => void;
}

export function AiPanel({ reading, sid, onChange }: Props) {
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState('');
  const active = isActive(reading.ai_status);

  // 진행 중일 때만 10초 간격으로 상태를 조회하고, 끝나면 멈춘다.
  useAnalysisPolling(reading.share_id, active, (s: AnalysisStatus) =>
    onChange({ ai_status: s.ai_status, ai_type: s.ai_type, request_id: s.request_id, error_message: s.error_message, ai_result: s.ai_result }),
    POLL_INTERVAL_MS, reading.topic === 'classic' ? sid ?? undefined : undefined,
    (message) => onChange({ai_status: 'failed', error_message: message}),
  );

  const request = async (ai: AiType) => {
    if (!sid || requesting || active) return;
    setRequesting(true);
    setError('');
    try {
      const acc = await api.requestAnalysis(ai, reading.share_id, sid);
      onChange({ ai_status: acc.ai_status, ai_type: acc.ai_type, request_id: acc.request_id, error_message: null, ai_result: null });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'AI 해석을 요청하지 못했습니다.');
    } finally {
      setRequesting(false);
    }
  };

  const retryType: AiType = reading.ai_type ?? 'gemini';
  const busy = requesting || active;

  return (
    <section aria-label="AI 해석" className="mt-6 rounded-xl border border-line bg-panel p-4 text-left">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="font-bold">AI 타로 해석</h4>
        <AiStatusBadge status={reading.ai_status} />
      </div>

      {sid && (
        <div className="flex flex-wrap gap-2">
          {(['gemini', 'nova'] as const).map((ai) => (
            <button
              key={ai}
              type="button"
              disabled={busy}
              onClick={() => void request(ai)}
              className="rounded-full border border-gold px-4 py-1.5 text-sm font-semibold text-gold hover:bg-gold hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              {AI_LABEL[ai]}로 해석 받기
            </button>
          ))}
        </div>
      )}
      {!sid && reading.ai_status === 'idle' && <p className="text-sm text-mute">이 결과에는 아직 AI 해석이 없습니다.</p>}

      {active && (
        <p className="mt-3 text-sm text-mute" aria-live="polite">
          {reading.ai_type ? AI_LABEL[reading.ai_type] : 'AI'}가 해석을 쓰고 있어요. {Math.max(1, Math.round(POLL_INTERVAL_MS / 1000))}초마다 확인하고, 끝나면 자동으로 보여 드려요. 기본 해석은 그대로 볼 수 있어요.
        </p>
      )}

      {reading.ai_status === 'failed' && (
        <div className="mt-3 rounded-lg border border-bad/40 bg-bad/10 p-3 text-sm" role="alert">
          <p>{reading.error_message || 'AI 해석에 실패했습니다.'}</p>
          <p className="mt-1 text-mute">기본 해석은 그대로 남아 있어요.</p>
          {sid && (
            <button type="button" disabled={busy} onClick={() => void request(retryType)} className="mt-2 rounded-full bg-bad px-4 py-1 font-semibold text-ink disabled:opacity-40">
              {AI_LABEL[retryType]}로 다시 요청
            </button>
          )}
        </div>
      )}

      {error && (
        <p className="mt-3 text-sm text-bad" role="alert">
          {error}
        </p>
      )}

      {reading.ai_status === 'completed' && reading.ai_result && <AiResultView result={reading.ai_result} aiType={reading.ai_type} />}
    </section>
  );
}
