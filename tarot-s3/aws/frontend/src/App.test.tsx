// 화면 전체 흐름 테스트: 가짜 API 서버 + 실제 React 컴포넌트
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { installFakeServer } from './test/fakeServer';

beforeEach(() => {
  // 모션 줄이기 환경으로 연출 대기 시간을 줄인다
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
  history.pushState({}, '', '/');
});
afterEach(() => {
  vi.unstubAllGlobals();
});

async function playToResult(user: ReturnType<typeof userEvent.setup>) {
  render(<App />);
  await user.click(screen.getByRole('button', { name: /타로보러가기/ }));
  for (let n = 1; n <= 10; n += 1) {
    await screen.findByText(`QUESTION ${String(n).padStart(2, '0')} / 10`);
    await user.click(await screen.findByRole('button', { name: /^A\./ }));
    await user.click(await screen.findByRole('button', { name: n === 10 ? /최종 티어 공개/ : /다음 문제/ }));
  }
  expect((await screen.findAllByText('DIAMOND')).length).toBeGreaterThan(0); // 헤더와 결과 화면에 모두 표시
  await user.click(screen.getByRole('button', { name: /연애 랭크전/ }));
  await user.click(await screen.findByRole('button', { name: /빨리 감기/ })); // 대사 자동 진행
  const card = await screen.findByRole('button', { name: '5번 카드 고르기' }, { timeout: 10_000 });
  await waitFor(() => expect(card).toBeEnabled(), { timeout: 10_000 });
  await user.click(card);
  await screen.findByText('기본 해석', {}, { timeout: 15_000 });
}

describe('타로 서비스 화면', () => {
  it('배치고사 → 티어 → 주제 → 카드 선택 → 결과까지 진행하고 서버에 올바른 값을 보낸다', async () => {
    const fake = installFakeServer();
    await playToResult(userEvent.setup());
    expect(screen.getByText(/여황제\(정방향\)가 나왔다/)).toBeInTheDocument();
    expect(screen.getByText('오늘의 승급 퀘스트')).toBeInTheDocument();
    expect(fake.calls.filter((c) => c.path === '/quiz/answer')).toHaveLength(10);
    expect(fake.calls.find((c) => c.path === '/reading/draw')?.body).toEqual({ sid: 'sid-1', topic: 'love' });
    expect(fake.calls.find((c) => c.path === '/reading/pick')?.body).toEqual({ sid: 'sid-1', pick: 4 });
  }, 40_000);

  it('Gemini 해석: 요청 → 진행 상태 표시 → 완료 후 결과 표시, 완료되면 상태 조회를 멈춘다', async () => {
    const fake = installFakeServer({ completeAfterPolls: 2 });
    const user = userEvent.setup();
    await playToResult(user);
    await user.click(screen.getByRole('button', { name: /Google Gemini로 해석 받기/ }));

    expect(fake.calls.find((c) => c.path === '/gemini-readings')?.body).toEqual({ shareId: 'abcd1234', sid: 'sid-1' });
    expect(await screen.findByText(/해석을 쓰고 있어요/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Amazon Nova로 해석 받기/ })).toBeDisabled(); // 진행 중에는 중복 요청 불가

    const result = await screen.findByTestId('ai-result', {}, { timeout: 5_000 });
    expect(result).toHaveTextContent('AI가 쓴 해석 본문입니다.');
    expect(result).toHaveTextContent('#시작');
    expect(result).toHaveTextContent('fake-model');
    expect(screen.getByText('AI 해석 완료')).toBeInTheDocument();
    expect(screen.getByText(/기본 해석 문장입니다/)).toBeInTheDocument(); // 기본 해석도 그대로

    const polls = fake.count('/readings/abcd1234/status');
    expect(polls).toBe(2);
    await new Promise((r) => setTimeout(r, 400)); // 폴링 간격(60ms)의 여러 배
    expect(fake.count('/readings/abcd1234/status')).toBe(polls);
  }, 40_000);

  it('Nova 버튼은 /nova-readings 를 호출한다', async () => {
    const fake = installFakeServer();
    const user = userEvent.setup();
    await playToResult(user);
    await user.click(screen.getByRole('button', { name: /Amazon Nova로 해석 받기/ }));
    expect(fake.calls.find((c) => c.path === '/nova-readings')).toBeTruthy();
    expect(fake.calls.find((c) => c.path === '/gemini-readings')).toBeUndefined();
    await screen.findByTestId('ai-result', {}, { timeout: 5_000 });
  }, 40_000);

  it('AI 해석이 실패해도 기본 해석은 남고, 다시 요청하면 성공한다', async () => {
    const fake = installFakeServer({ failFirst: true, completeAfterPolls: 1 });
    const user = userEvent.setup();
    await playToResult(user);
    await user.click(screen.getByRole('button', { name: /Google Gemini로 해석 받기/ }));

    const alert = await screen.findByText('Mock AI 실패', {}, { timeout: 5_000 });
    expect(alert).toBeInTheDocument();
    expect(screen.getByText(/기본 해석 문장입니다/)).toBeInTheDocument();
    const failedPolls = fake.count('/readings/abcd1234/status');
    await new Promise((r) => setTimeout(r, 300));
    expect(fake.count('/readings/abcd1234/status')).toBe(failedPolls); // 실패 후 조회 중단

    await user.click(screen.getByRole('button', { name: /Google Gemini로 다시 요청/ }));
    expect(await screen.findByTestId('ai-result', {}, { timeout: 5_000 })).toHaveTextContent('AI가 쓴 해석 본문입니다.');
    expect(fake.count('/gemini-readings')).toBe(2);
  }, 40_000);

  it('AI 요청 접수가 거절되면 오류를 보여 주고 다시 시도할 수 있다', async () => {
    installFakeServer({ rejectRequest: true });
    const user = userEvent.setup();
    await playToResult(user);
    await user.click(screen.getByRole('button', { name: /Amazon Nova로 해석 받기/ }));
    expect(await screen.findByText(/요청을 전달하지 못했습니다/)).toBeInTheDocument();
    expect(screen.getByText(/기본 해석 문장입니다/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Amazon Nova로 해석 받기/ })).toBeEnabled();
  }, 40_000);

  it('세션이 만료되면(410) 안내하고 처음으로 돌아갈 수 있다', async () => {
    installFakeServer({ expireSession: true });
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: /타로보러가기/ }));
    await user.click(await screen.findByRole('button', { name: /^A\./ }));
    expect(await screen.findByText('세션이 만료되었어요')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '처음으로' }));
    expect(screen.getByRole('button', { name: /랭크전 시작/ })).toBeInTheDocument();
  });
});

describe('공유 페이지 /r/{id}', () => {
  it('결과를 보여 주고 AI 요청 버튼은 숨긴다', async () => {
    installFakeServer();
    history.pushState({}, '', '/r/abcd1234');
    render(<App />);
    expect(await screen.findByText(/기본 해석 문장입니다/)).toBeInTheDocument();
    expect(screen.getByText(/DIAMOND · 두뇌 풀가동 · 6\/10/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /해석 받기/ })).toBeNull();
    expect(screen.getByRole('link', { name: /나도 티어 확인하기/ })).toHaveAttribute('href', '/');
  });

  it('없는 결과는 안내 문구를 보여 준다', async () => {
    installFakeServer();
    history.pushState({}, '', '/r/zzzzzzzz');
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('존재하지 않는 결과입니다.');
  });
});
