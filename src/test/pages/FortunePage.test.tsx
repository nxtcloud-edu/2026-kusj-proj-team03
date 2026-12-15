import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FORTUNE, FORTUNE_CATEGORIES } from '../../../backend/shared/tarot/fortune'
import { MAJOR_ARCANA } from '../../../backend/shared/tarot/majorArcana'
import { TAROT_IMAGE_FILES } from '../../data/tarotImages'
import { shuffleCards } from '../../lib/spread'
import { mockReducedMotion, renderAt } from './helpers'

const ORDER = shuffleCards(() => 0)

let restoreMotion: () => void = () => {}

beforeEach(() => {
  restoreMotion = mockReducedMotion(true) // 모션 없이 바로 카드를 고를 수 있게 한다(모션 자체는 CardSpread 테스트가 확인)
  vi.spyOn(crypto, 'getRandomValues').mockImplementation(((a: Uint32Array) => {
    a[0] = 0
    return a
  }) as never)
})
afterEach(() => {
  cleanup()
  restoreMotion()
  vi.restoreAllMocks()
})

describe('FortunePage', () => {
  it('다섯 분야를 고르게 하고 고르기 전에는 카드를 펼칠 수 없다', () => {
    renderAt('/fortune')
    expect(screen.getAllByRole('radio').map((r) => r.parentElement?.textContent)).toEqual([...FORTUNE_CATEGORIES])
    expect(screen.getByRole('button', { name: '카드 펼치기' })).toBeDisabled()
    expect(screen.queryByRole('group', { name: /카드를 한 장 골라/ })).not.toBeInTheDocument()
  })

  it('펼치면 뒷면 카드 22장이 나오고 어떤 카드인지는 보이지 않는다', async () => {
    renderAt('/fortune')
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: '금전운' }))
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    const group = screen.getByRole('group', { name: /카드를 한 장 골라/ })
    expect(group.querySelectorAll('button')).toHaveLength(22)
    for (const card of MAJOR_ARCANA) expect(screen.queryByText(card.name)).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /^금전운 · / })).not.toBeInTheDocument()
  })

  it('고른 자리의 카드로 그 분야의 해석이 나오고 결과 제목으로 포커스가 옮겨 간다', async () => {
    renderAt('/fortune')
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: '금전운' }))
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    await user.click(screen.getByRole('button', { name: '12번째 카드' }))
    const card = MAJOR_ARCANA[ORDER[11]]
    const heading = screen.getByRole('heading', { level: 2, name: `금전운 · ${card.name}` })
    expect(heading).toHaveFocus()
    expect(screen.getByText(FORTUNE[card.id].금전운)).toBeInTheDocument()
    const faces = document.querySelectorAll('figure img')
    expect(faces).toHaveLength(1)
    expect(faces[0].getAttribute('src')).toBe(`/tarot/00_Major/${TAROT_IMAGE_FILES[card.id]}`)
    expect(screen.getByRole('complementary', { name: '이용 안내' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '12번째 카드, 선택함' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('다시 뽑기는 같은 분야로 카드를 새로 섞어 펼치고 이전 결과를 지운다', async () => {
    renderAt('/fortune')
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: '연애운' }))
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    await user.click(screen.getByRole('button', { name: '1번째 카드' }))
    await user.click(screen.getByRole('button', { name: '다시 뽑기' }))
    expect(screen.queryByRole('heading', { name: /^연애운 · / })).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '연애운' })).toBeChecked()
    await user.click(screen.getByRole('button', { name: '22번째 카드' }))
    const card = MAJOR_ARCANA[ORDER[21]]
    expect(screen.getByRole('heading', { level: 2, name: `연애운 · ${card.name}` })).toBeInTheDocument()
    expect(screen.getByText(FORTUNE[card.id].연애운)).toBeInTheDocument()
  })

  it('분야를 바꾸면 펼친 카드와 결과가 사라진다', async () => {
    renderAt('/fortune')
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: '연애운' }))
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    await user.click(screen.getByRole('button', { name: '1번째 카드' }))
    await user.click(screen.getByRole('radio', { name: '학업운' }))
    expect(screen.queryByRole('heading', { name: /^연애운 · / })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: /카드를 한 장 골라/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '카드 펼치기' })).toBeEnabled()
  })

  it('키보드만으로 카드를 고를 수 있다', async () => {
    renderAt('/fortune')
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: '진로운' }))
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    screen.getByRole('button', { name: '1번째 카드' }).focus()
    await user.keyboard('{End}{Enter}')
    const card = MAJOR_ARCANA[ORDER[21]]
    expect(screen.getByRole('heading', { level: 2, name: `진로운 · ${card.name}` })).toBeInTheDocument()
  })

  it('선택과 결과를 브라우저 저장소에 쓰지 않는다', async () => {
    const set = vi.spyOn(Storage.prototype, 'setItem')
    renderAt('/fortune')
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: '대인관계운' }))
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    await user.click(screen.getByRole('button', { name: '6번째 카드' }))
    expect(set).not.toHaveBeenCalled()
  })
})
