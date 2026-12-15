import type { AiStatus } from '../types';

const LABEL: Record<AiStatus, { text: string; cls: string }> = {
  idle: { text: 'AI 해석 전', cls: 'bg-line text-mute' },
  pending: { text: '요청 접수됨', cls: 'bg-amber-400/20 text-amber-200' },
  processing: { text: 'AI가 카드를 읽는 중', cls: 'bg-sky-400/20 text-sky-200' },
  completed: { text: 'AI 해석 완료', cls: 'bg-ok/20 text-ok' },
  failed: { text: 'AI 해석 실패', cls: 'bg-bad/20 text-bad' },
};

export function AiStatusBadge({ status }: { status: AiStatus }) {
  const l = LABEL[status];
  return (
    <span role="status" className={`inline-block rounded-full px-3 py-0.5 text-xs font-semibold ${l.cls}`}>
      {l.text}
    </span>
  );
}
