import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../services/api';
import type { AnalysisStatus, AiStatus } from '../types';
import { POLL_INTERVAL_MS, useAnalysisPolling } from './useAnalysisPolling';

const st = (ai_status: AiStatus): AnalysisStatus => ({ share_id: 'abcd1234', ai_status, ai_type: 'gemini', request_id: 'r', error_message: null, ai_result: null, updated_at: '' });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useAnalysisPolling', () => {
  it('기본 간격은 10초다(환경변수가 없을 때)', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_POLL_INTERVAL_MS', '');
    const mod = await import('./useAnalysisPolling');
    expect(mod.POLL_INTERVAL_MS).toBe(10_000);
    vi.unstubAllEnvs();
    expect(POLL_INTERVAL_MS).toBe(60); // 테스트 환경 설정값
  });

  it('지정한 간격마다 조회하고, completed가 되면 더 조회하지 않는다', async () => {
    const seq: AiStatus[] = ['pending', 'processing', 'completed'];
    const spy = vi.spyOn(api, 'getStatus').mockImplementation(async () => st(seq.shift() ?? 'completed'));
    const onUpdate = vi.fn();
    renderHook(() => useAnalysisPolling('abcd1234', true, onUpdate, 10_000));

    expect(spy).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(9_999));
    expect(spy).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(spy).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(spy).toHaveBeenCalledTimes(3);
    expect(onUpdate.mock.calls.map((c) => c[0].ai_status)).toEqual(['pending', 'processing', 'completed']);

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(spy).toHaveBeenCalledTimes(3); // 완료 후에는 조회하지 않는다
  });

  it('failed가 되면 조회를 멈춘다', async () => {
    const spy = vi.spyOn(api, 'getStatus').mockResolvedValue(st('failed'));
    renderHook(() => useAnalysisPolling('abcd1234', true, vi.fn(), 1_000));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('active가 false이면 조회하지 않고, 언마운트하면 멈춘다', async () => {
    const spy = vi.spyOn(api, 'getStatus').mockResolvedValue(st('processing'));
    const idle = renderHook(() => useAnalysisPolling('abcd1234', false, vi.fn(), 1_000));
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(spy).not.toHaveBeenCalled();
    idle.unmount();

    const live = renderHook(() => useAnalysisPolling('abcd1234', true, vi.fn(), 1_000));
    await act(() => vi.advanceTimersByTimeAsync(2_500));
    expect(spy).toHaveBeenCalledTimes(2);
    live.unmount();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('일시적인 네트워크 오류는 계속 재시도한다', async () => {
    const spy = vi.spyOn(api, 'getStatus').mockRejectedValueOnce(new Error('net')).mockResolvedValue(st('completed'));
    const onUpdate = vi.fn();
    renderHook(() => useAnalysisPolling('abcd1234', true, onUpdate, 1_000));
    await act(() => vi.advanceTimersByTimeAsync(3_500));
    expect(spy).toHaveBeenCalledTimes(2);
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });
});
