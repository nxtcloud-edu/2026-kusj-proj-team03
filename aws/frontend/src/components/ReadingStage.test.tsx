import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReadingStage } from './ReadingStage';
import { makeReading } from '../test/fakeServer';

const draw = {
  count: 9, topic: 'daily' as const, topic_name: '오늘의 일일 퀘스트',
  character: { name: '소피', title: '아침별 견습 점술가', image: '/characters/daily.jpg', accent: '#9fd8c0', intro: ['안녕!'] },
};
const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getAnimations');
afterEach(() => {
  if (original) Object.defineProperty(HTMLElement.prototype, 'getAnimations', original);
  else Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations');
  vi.unstubAllGlobals();
});
function mount() {
  const pick = vi.fn(async () => makeReading());
  render(<ReadingStage draw={draw} again tierName="GOLD" tierMsg="" pick={pick} onDone={vi.fn()} onExit={vi.fn()} onError={vi.fn()} />);
  return pick;
}
it('마지막 펼치기 동작 전에는 선택할 수 없고, 끝나면 한 장만 선택한다', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  const complete: Array<() => void> = [];
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', { configurable: true, value() {
    return [{ finished: new Promise<void>(resolve => complete.push(resolve)) }];
  }});
  const pick = mount();
  fireEvent.click(screen.getByRole('button', { name: /빨리 감기/ }));
  const cards = await screen.findAllByRole('button', { name: /번 카드 고르기/ }, {timeout: 4000});
  expect(cards).toHaveLength(9);
  await waitFor(() => expect(complete).toHaveLength(9));
  expect(screen.getByRole('region')).toHaveAttribute('data-phase', 'deal');
  await act(async () => { complete.slice(0,8).forEach(fn => fn()); });
  cards.forEach(button => expect(button).toBeDisabled());
  fireEvent.click(cards[0]!);
  expect(pick).not.toHaveBeenCalled();
  await act(async () => { complete[8]!(); });
  await waitFor(() => expect(cards[4]).toBeEnabled());
  fireEvent.click(cards[4]!);
  fireEvent.click(cards[1]!);
  await waitFor(() => expect(pick).toHaveBeenCalledExactlyOnceWith(4));
  cards.forEach(button => expect(button).toBeDisabled());
});
it('모션 줄이기 환경에서 애니메이션 이벤트 없이도 선택 화면에 도착한다', async () => {
  vi.stubGlobal('matchMedia', () => ({matches: true}));
  mount();
  const final = await screen.findByRole('button', {name:'9번 카드 고르기'});
  await waitFor(() => expect(final).toBeEnabled());
  expect(screen.getByRole('region')).toHaveAttribute('data-phase','choose');
});
