// AI 해석 상태를 일정 간격(기본 10초)으로 조회한다.
// completed/failed가 되거나, 리딩이 바뀌거나, 화면이 사라지면 조회를 멈춘다.
import { useEffect, useRef } from 'react';
import { api } from '../services/api';
import type { AnalysisStatus } from '../types';
import { isActive } from '../types';

export const POLL_INTERVAL_MS = Number(import.meta.env.VITE_POLL_INTERVAL_MS) > 0 ? Number(import.meta.env.VITE_POLL_INTERVAL_MS) : 10_000;
export const MAX_POLL_FAILURES = 30; // 네트워크 오류가 이어져도 약 5분까지만 재시도

export function useAnalysisPolling(shareId: string | null, active: boolean, onUpdate: (s: AnalysisStatus) => void, intervalMs = POLL_INTERVAL_MS, sid?: string, onError?: (message: string) => void) {
  const cb = useRef(onUpdate);
  cb.current = onUpdate;
  const err = useRef(onError);
  err.current = onError;

  useEffect(() => {
    if (!shareId || !active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    const tick = async () => {
      try {
        const s = await (sid ? api.getStatus(shareId, sid) : api.getStatus(shareId));
        if (stopped) return;
        failures = 0;
        cb.current(s);
        if (!isActive(s.ai_status)) return; // 끝났으면 더 조회하지 않는다
      } catch (cause) {
        if (stopped) return;
        failures += 1;
        const code = (cause as {status?: number})?.status;
        if (failures >= MAX_POLL_FAILURES || [403,404,410].includes(code ?? 0)) {
          err.current?.(code === 410 ? '리딩 세션이 만료되었습니다. 카드를 다시 뽑아 주세요.' : '결과를 확인할 수 없습니다. 연결을 확인한 뒤 다시 시도해 주세요.');
          return;
        }
      }
      timer = setTimeout(tick, intervalMs);
    };

    timer = setTimeout(tick, intervalMs);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [shareId, active, intervalMs, sid]);
}
