import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FORTUNE, FORTUNE_CATEGORIES } from '../../../backend/shared/tarot/fortune'
import { MAJOR_ARCANA } from '../../../backend/shared/tarot/majorArcana'
import { drawFortune, randomIndex } from '../../lib/fortune'
import { renderAt } from './helpers'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('FortunePage', () => {
  it('다섯 분야를 고르게 하고 고르기 전에는 뽑을 수 없다', () => {
    renderAt('/fortune')
    expect(screen.getAllByRole('radio').map((r) => r.parentElement?.textContent)).toEqual([...FORTUNE_CATEGORIES])
    expect(screen.getByRole('button', { name: '카드 뽑기' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: '다시 뽑기' })).not.toBeInTheDocument()
  })

  it('뽑은 카드의 해당 분야 해석을 보여 주고, 다시 뽑기는 같은 분야에서 다시 뽑는다', async () => {
    const picks = [3, 17]
    vi.spyOn(crypto, 'getRandomValues').mockImplementation(((a: Uint32Array) => {
      a[0] = picks.shift() ?? 0
      return a
    }) as never)
    renderAt('/fortune')
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: '금전운' }))
    await user.click(screen.getByRole('button', { name: '카드 뽑기' }))
    expect(screen.getByRole('heading', { level: 2, name: `금전운 · ${MAJOR_ARCANA[3].name}` })).toBeInTheDocument()
    expect(screen.getByText(FORTUNE[3].금전운)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '다시 뽑기' }))
    expect(screen.getByRole('heading', { level: 2, name: `금전운 · ${MAJOR_ARCANA[17].name}` })).toBeInTheDocument()
    expect(screen.getByText(FORTUNE[17].금전운)).toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: '이용 안내' })).toBeInTheDocument()
  })

  it('분야를 바꾸면 이전 결과가 사라진다', async () => {
    renderAt('/fortune')
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: '연애운' }))
    await user.click(screen.getByRole('button', { name: '카드 뽑기' }))
    expect(screen.getByRole('heading', { level: 2, name: /^연애운 · / })).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: '학업운' }))
    expect(screen.queryByRole('heading', { level: 2, name: /^연애운 · / })).not.toBeInTheDocument()
  })
})

describe('lib/fortune', () => {
  it('drawFortune은 22장 모두에서 5개 분야 문구를 돌려준다', () => {
    for (let i = 0; i < 22; i++) {
      for (const c of FORTUNE_CATEGORIES) {
        const d = drawFortune(c, () => i)
        expect(d.card.id).toBe(i)
        expect(d.text).toBe(FORTUNE[d.card.id][c])
      }
    }
  })

  it('randomIndex는 범위 안의 정수만 돌려주고 치우친 값(거부 구간)은 다시 뽑는다', () => {
    const seq = [0xffffffff, 0xfffffffe, 5]
    expect(randomIndex(22, () => seq.shift() as number)).toBe(5 % 22)
    for (let i = 0; i < 200; i++) {
      const v = randomIndex(22)
      expect(Number.isInteger(v) && v >= 0 && v < 22).toBe(true)
    }
    expect(() => randomIndex(0)).toThrow()
    expect(() => randomIndex(1.5)).toThrow()
  })

  it('randomIndex는 22개 값을 모두 낼 수 있다', () => {
    const seen = new Set<number>()
    for (let i = 0; i < 22; i++) seen.add(randomIndex(22, () => i))
    expect(seen.size).toBe(22)
  })
})
