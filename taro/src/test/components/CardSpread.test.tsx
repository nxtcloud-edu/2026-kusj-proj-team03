import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import CardSpread from '../../components/CardSpread'
import { DECK_CARDS, SHUFFLE_MS, SPREAD_CARD_MS, SPREAD_STAGGER_MS, spreadTotalMs } from '../../components/cardSpreadTiming'
import { mockReducedMotion } from '../pages/helpers'

let restore: () => void = () => {}
afterEach(() => {
  cleanup()
  restore()
  restore = () => {}
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (HTMLElement.prototype as { animate?: unknown }).animate
})

function Harness({ onPicked, round = 0 }: { onPicked?: (i: number) => void; round?: number }) {
  const [picked, setPicked] = useState<number | null>(null)
  return (
    <>
      <h2 id="lbl">카드를 고르세요</h2>
      <CardSpread
        key={round}
        count={22}
        picked={picked}
        labelledBy="lbl"
        onPick={(i) => {
          setPicked(i)
          onPicked?.(i)
        }}
      />
    </>
  )
}

/** 섞기와 펼치기를 끝까지 진행한다. 다음 단계의 타이머는 화면이 갱신된 뒤에 만들어지므로 단계별로 나눠 진행한다. */
function finishMotion() {
  act(() => {
    vi.advanceTimersByTime(SHUFFLE_MS)
  })
  act(() => {
    vi.advanceTimersByTime(spreadTotalMs(22))
  })
}

const cards = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="group"] button'))

describe('CardSpread 선택(움직임 줄이기: 바로 고를 수 있다)', () => {
  it('22장을 뒷면 버튼으로 펼치고 이름에는 자리 번호만 있다(카드의 정체가 없다)', () => {
    restore = mockReducedMotion(true)
    render(<Harness />)
    expect(cards()).toHaveLength(22)
    expect(cards()[0]).toHaveAccessibleName('1번째 카드')
    expect(cards()[21]).toHaveAccessibleName('22번째 카드')
    expect(screen.getByRole('group', { name: '카드를 고르세요' })).toBeInTheDocument()
    for (const c of cards()) expect(c.textContent).toBe('')
  })

  it('섞기와 펼치기 없이 바로 시작하고 덱 모션이 없다', () => {
    restore = mockReducedMotion(true)
    const animate = vi.fn()
    ;(HTMLElement.prototype as { animate?: unknown }).animate = animate
    render(<Harness />)
    expect(document.querySelector('[data-deck]')).toBeNull()
    expect(cards().every((c) => !c.disabled)).toBe(true)
    expect(screen.getByRole('group')).toHaveAttribute('aria-busy', 'false')
    expect(animate).not.toHaveBeenCalled()
  })

  it('누른 자리를 알리고, 고른 카드만 눌린 상태로 남고 나머지는 비활성이 된다', async () => {
    restore = mockReducedMotion(true)
    const onPicked = vi.fn()
    render(<Harness onPicked={onPicked} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '7번째 카드' }))
    expect(onPicked).toHaveBeenCalledExactlyOnceWith(6)
    expect(screen.getByRole('button', { name: '7번째 카드, 선택함' })).toHaveAttribute('aria-pressed', 'true')
    expect(document.querySelectorAll('button:disabled')).toHaveLength(21)
    expect(document.querySelectorAll('button[aria-pressed="true"]')).toHaveLength(1)
  })

  it('고른 카드는 위로 튀어 오르는 모션 클래스를 받고 나머지는 흐려진다', async () => {
    restore = mockReducedMotion(true)
    render(<Harness />)
    expect(document.querySelector('.card-chosen')).toBeNull()
    await userEvent.setup().click(screen.getByRole('button', { name: '3번째 카드' }))
    const chosen = document.querySelectorAll('.card-chosen')
    expect(chosen).toHaveLength(1)
    expect(chosen[0]).toBe(screen.getByRole('button', { name: '3번째 카드, 선택함' }))
    expect(document.querySelectorAll('button.opacity-40')).toHaveLength(21)
  })

  it('고른 뒤에는 다른 카드를 눌러도 바뀌지 않는다', async () => {
    restore = mockReducedMotion(true)
    const onPicked = vi.fn()
    render(<Harness onPicked={onPicked} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '3번째 카드' }))
    await user.click(document.querySelector('button:disabled') as HTMLButtonElement)
    expect(onPicked).toHaveBeenCalledTimes(1)
  })

  it('탭 이동 지점은 하나이고 방향키, Home, End로 옮기며 Enter로 고른다', async () => {
    restore = mockReducedMotion(true)
    const onPicked = vi.fn()
    render(<Harness onPicked={onPicked} />)
    const user = userEvent.setup()
    expect(document.querySelectorAll('button[tabindex="0"]')).toHaveLength(1)
    await user.tab()
    expect(screen.getByRole('button', { name: '1번째 카드' })).toHaveFocus()
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowDown}')
    expect(screen.getByRole('button', { name: '4번째 카드' })).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByRole('button', { name: '3번째 카드' })).toHaveFocus()
    await user.keyboard('{End}')
    expect(screen.getByRole('button', { name: '22번째 카드' })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('button', { name: '22번째 카드' })).toHaveFocus()
    await user.keyboard('{Home}')
    expect(screen.getByRole('button', { name: '1번째 카드' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onPicked).toHaveBeenCalledExactlyOnceWith(0)
  })

  it('Space로도 고를 수 있다', async () => {
    restore = mockReducedMotion(true)
    const onPicked = vi.fn()
    render(<Harness onPicked={onPicked} />)
    const user = userEvent.setup()
    await user.tab()
    await user.keyboard('{ArrowRight} ')
    expect(onPicked).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('색 표현은 토큰만 쓰고 임의 색값이 없다', () => {
    restore = mockReducedMotion(true)
    const { container } = render(<Harness />)
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/)
  })
})

describe('CardSpread 배치(아치 모양과 겹침)', () => {
  const px = (v: string) => parseFloat(v)
  const centerOf = (c: HTMLButtonElement) => ({ x: px(c.style.left) + px(c.style.width) / 2, y: px(c.style.top) + px(c.style.height) / 2 })

  it('모든 카드가 절대 위치와 크기를 가지고, 오른쪽 카드가 위에 쌓인다', () => {
    restore = mockReducedMotion(true)
    render(<Harness />)
    for (const c of cards()) {
      expect(c.style.left).toMatch(/px$/)
      expect(c.style.top).toMatch(/px$/)
      expect(px(c.style.width)).toBeGreaterThan(0)
      expect(px(c.style.height)).toBeCloseTo(px(c.style.width) * (5 / 3), 3)
      expect(c.classList.contains('absolute')).toBe(true)
    }
    expect(cards().map((c) => Number(c.style.zIndex))).toEqual(Array.from({ length: 22 }, (_, i) => i + 1))
  })

  it('아치(반원): 첫 카드는 왼쪽으로, 마지막 카드는 오른쪽으로 크게 기울고 가운데 카드는 거의 똑바르다', () => {
    restore = mockReducedMotion(true)
    render(<Harness />)
    const angles = cards().map((c) => parseFloat(c.style.rotate))
    expect(angles[0]).toBeCloseTo(-78, 3)
    expect(angles[21]).toBeCloseTo(78, 3)
    expect(Math.abs(angles[10])).toBeLessThan(5)
    for (let i = 1; i < 22; i++) expect(angles[i]).toBeGreaterThan(angles[i - 1])
  })

  it('아치 모양: 가운데 카드가 가장 높고 양 끝 카드는 아래로 내려온다', () => {
    restore = mockReducedMotion(true)
    render(<Harness />)
    const ys = cards().map((c) => centerOf(c).y)
    const top = Math.min(...ys)
    expect(ys[10]).toBeCloseTo(top, 0)
    expect(ys[0]).toBeGreaterThan(top + px(cards()[0].style.height))
    expect(ys[21]).toBeCloseTo(ys[0], 3)
  })

  it('이웃 카드와 일부 겹치되 완전히 가리지 않는다(중심 거리가 카드 너비의 55%~100%)', () => {
    restore = mockReducedMotion(true)
    render(<Harness />)
    const w = px(cards()[0].style.width)
    for (let i = 1; i < 22; i++) {
      const a = centerOf(cards()[i - 1])
      const b = centerOf(cards()[i])
      const d = Math.hypot(b.x - a.x, b.y - a.y)
      expect(d).toBeGreaterThan(w * 0.55)
      expect(d).toBeLessThan(w)
    }
  })

  it('카드가 이전 격자 배치보다 크다(너비 70px 이상, 측정할 수 없는 환경의 기본 너비 1000px 기준)', () => {
    restore = mockReducedMotion(true)
    render(<Harness />)
    expect(px(cards()[0].style.width)).toBeGreaterThanOrEqual(70)
  })

  it('영역 높이가 아치 전체를 담는다', () => {
    restore = mockReducedMotion(true)
    render(<Harness />)
    const frame = screen.getByRole('group').parentElement as HTMLElement
    const bottom = Math.max(...cards().map((c) => px(c.style.top) + px(c.style.height)))
    expect(px(frame.style.height)).toBeGreaterThan(bottom - 1)
  })

  it('영역 너비가 바뀌면 배치를 다시 계산한다(중간 너비는 2줄 아치)', () => {
    restore = mockReducedMotion(true)
    let width = 1200
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      () => ({ width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
    )
    let notify: () => void = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          notify = cb
        }
        observe() {}
        disconnect() {}
      },
    )
    render(<Harness />)
    // 1200px: 1줄 아치. 첫 카드와 마지막 카드의 기울기가 +-78도
    expect(parseFloat(cards()[0].style.rotate)).toBeCloseTo(-78, 3)
    expect(parseFloat(cards()[21].style.rotate)).toBeCloseTo(78, 3)
    const wide = px(cards()[0].style.width)
    width = 700
    act(() => notify())
    // 700px: 2줄 아치. 11번째 카드(두 번째 줄의 첫 카드)가 다시 왼쪽 끝 각도로 시작한다
    expect(parseFloat(cards()[0].style.rotate)).toBeCloseTo(-58, 3)
    expect(parseFloat(cards()[10].style.rotate)).toBeCloseTo(58, 3)
    expect(parseFloat(cards()[11].style.rotate)).toBeCloseTo(-58, 3)
    expect(px(cards()[0].style.width)).not.toBe(wide)
    rect.mockRestore()
    vi.unstubAllGlobals()
  })
})

describe('CardSpread 섞기와 펼치기 모션', () => {
  function withAnimate() {
    const animate = vi.fn()
    ;(HTMLElement.prototype as { animate?: unknown }).animate = animate
    return animate
  }

  it('처음에는 덱을 섞는 모션을 보여 주고 카드는 숨겨져 있으며 누를 수 없다', () => {
    restore = mockReducedMotion(false)
    vi.useFakeTimers()
    render(<Harness />)
    expect(screen.getByRole('status')).toHaveTextContent('카드를 섞고 있어요…')
    const deck = document.querySelector('[data-deck]')
    expect(deck).not.toBeNull()
    expect(deck?.querySelectorAll('.deck-card')).toHaveLength(DECK_CARDS)
    expect(deck?.querySelectorAll('.deck-card-left').length).toBeGreaterThan(0)
    expect(deck?.querySelectorAll('.deck-card-right').length).toBeGreaterThan(0)
    expect(deck).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('group')).toHaveAttribute('aria-busy', 'true')
    expect(cards()).toHaveLength(22)
    expect(cards().every((c) => c.disabled && c.classList.contains('invisible'))).toBe(true)
  })

  it('섞는 동안 눌러도 아무 일도 없다', async () => {
    restore = mockReducedMotion(false)
    vi.useFakeTimers()
    const onPicked = vi.fn()
    render(<Harness onPicked={onPicked} />)
    await act(async () => {
      cards()[3].click()
    })
    expect(onPicked).not.toHaveBeenCalled()
  })

  it('섞기가 끝나면 덱이 사라지고 카드가 가운데에서 하나씩 시차를 두고 펼쳐진다', () => {
    restore = mockReducedMotion(false)
    vi.useFakeTimers()
    const animate = withAnimate()
    render(<Harness />)
    expect(animate).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(SHUFFLE_MS)
    })
    expect(screen.getByRole('status')).toHaveTextContent('카드를 펼치고 있어요…')
    expect(document.querySelector('[data-deck]')).toBeNull()
    expect(cards().every((c) => !c.classList.contains('invisible'))).toBe(true)
    expect(cards().every((c) => c.disabled)).toBe(true) // 펼치는 동안은 아직 고를 수 없다
    expect(animate).toHaveBeenCalledTimes(22)
    animate.mock.calls.forEach(([frames, options], i) => {
      expect(frames).toHaveLength(2)
      // 시작: 덱 자리(영역 가운데)에서 약간 기울고 작게, 끝: 제자리와 아치 위의 최종 기울기
      expect(frames[0].translate).toMatch(/^-?[\d.]+px -?[\d.]+px$/)
      expect(['-7deg', '7deg']).toContain(frames[0].rotate)
      expect(frames[0].scale).toBe(0.9)
      expect(frames[1].translate).toBe('0px 0px')
      expect(frames[1].rotate).toBe(cards()[i].style.rotate)
      expect(frames[1].scale).toBe(1)
      expect(options.delay).toBe(i * SPREAD_STAGGER_MS)
      expect(options.duration).toBe(SPREAD_CARD_MS)
      expect(options.fill).toBe('backwards')
    })
  })

  it('다 펼쳐지면 고를 수 있게 된다', async () => {
    restore = mockReducedMotion(false)
    vi.useFakeTimers()
    const onPicked = vi.fn()
    render(<Harness onPicked={onPicked} />)
    act(() => {
      vi.advanceTimersByTime(SHUFFLE_MS)
    })
    act(() => {
      vi.advanceTimersByTime(spreadTotalMs(22) - 1)
    })
    expect(cards().every((c) => c.disabled)).toBe(true)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.getByRole('status')).toHaveTextContent('카드를 모두 펼쳤어요.')
    expect(screen.getByRole('group')).toHaveAttribute('aria-busy', 'false')
    expect(cards().every((c) => !c.disabled)).toBe(true)
    act(() => cards()[5].click())
    expect(onPicked).toHaveBeenCalledExactlyOnceWith(5)
  })

  it('애니메이션 API가 없는 환경에서도 오류 없이 펼쳐진다', () => {
    restore = mockReducedMotion(false)
    vi.useFakeTimers()
    render(<Harness />)
    expect(() => finishMotion()).not.toThrow()
    expect(cards().every((c) => !c.disabled)).toBe(true)
  })

  it('다시 뽑기(키가 바뀜)는 섞기부터 다시 시작한다', () => {
    restore = mockReducedMotion(false)
    vi.useFakeTimers()
    const { rerender } = render(<Harness round={0} />)
    finishMotion()
    expect(cards().every((c) => !c.disabled)).toBe(true)
    rerender(<Harness round={1} />)
    expect(document.querySelector('[data-deck]')).not.toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('카드를 섞고 있어요…')
    expect(cards().every((c) => c.disabled)).toBe(true)
  })

  it('모션 중에 화면을 떠나도 오류가 나지 않는다(타이머 정리)', () => {
    restore = mockReducedMotion(false)
    vi.useFakeTimers()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { unmount } = render(<Harness />)
    unmount()
    act(() => {
      vi.advanceTimersByTime(SHUFFLE_MS + spreadTotalMs(22) + 1000)
    })
    vi.runOnlyPendingTimers()
    expect(error).not.toHaveBeenCalled()
  })

  it('모션 길이 상수가 정상 범위다(섞기 1~3초, 펼치기 2초 이내)', () => {
    expect(SHUFFLE_MS).toBeGreaterThanOrEqual(1000)
    expect(SHUFFLE_MS).toBeLessThanOrEqual(3000)
    expect(spreadTotalMs(22)).toBe(21 * SPREAD_STAGGER_MS + SPREAD_CARD_MS)
    expect(spreadTotalMs(22)).toBeLessThanOrEqual(2000)
    expect(spreadTotalMs(0)).toBe(SPREAD_CARD_MS)
  })
})
