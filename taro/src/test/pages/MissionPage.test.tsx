import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAJOR_ARCANA } from '../../../backend/shared/tarot/majorArcana'
import { MISSION_CATEGORIES, MISSION_DIFFICULTIES } from '../../data/missionTemplates'
import { buildMission } from '../../lib/mission'
import { TAROT_IMAGE_FILES } from '../../data/tarotImages'
import { shuffleCards } from '../../lib/spread'
import { mockReducedMotion, renderAt } from './helpers'

// 난수를 0으로 고정하면 섞인 순서가 shuffleCards(() => 0)과 같아져서 어느 자리가 어떤 카드인지 알 수 있다.
const ORDER = shuffleCards(() => 0)

let restoreMotion: () => void = () => {}

beforeEach(() => {
  restoreMotion = mockReducedMotion(true) // 모션 없이 바로 카드를 고를 수 있게 한다(모션 자체는 CardSpread 테스트가 확인)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 4, 17, 10, 0, 0))
  vi.spyOn(crypto, 'getRandomValues').mockImplementation(((a: Uint32Array) => {
    a[0] = 0
    return a
  }) as never)
})
afterEach(() => {
  cleanup()
  restoreMotion()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const setup = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

async function choose(user: ReturnType<typeof setup>, category = '건강', difficulty = /도전/) {
  await user.click(screen.getByRole('radio', { name: category }))
  await user.click(screen.getByRole('radio', { name: difficulty }))
}

describe('MissionPage', () => {
  it('분야 5개와 난이도 3개를 고르게 하고, 둘 다 고르기 전에는 카드를 펼칠 수 없다', async () => {
    renderAt('/mission')
    const user = setup()
    expect(screen.getAllByRole('radio')).toHaveLength(MISSION_CATEGORIES.length + MISSION_DIFFICULTIES.length)
    expect(screen.getByRole('button', { name: '카드 펼치기' })).toBeDisabled()
    await user.click(screen.getByRole('radio', { name: '학업' }))
    expect(screen.getByRole('button', { name: '카드 펼치기' })).toBeDisabled()
    await user.click(screen.getByRole('radio', { name: /보통/ }))
    expect(screen.getByRole('button', { name: '카드 펼치기' })).toBeEnabled()
    expect(screen.queryByRole('group', { name: /카드를 한 장 골라/ })).not.toBeInTheDocument()
  })

  it('펼치면 뒷면 카드 22장이 나오고, 어떤 카드인지는 아직 보이지 않는다', async () => {
    renderAt('/mission')
    const user = setup()
    await choose(user)
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    expect(screen.getByRole('heading', { level: 2, name: '마음이 가는 카드를 한 장 골라 주세요' })).toBeInTheDocument()
    const group = screen.getByRole('group', { name: /카드를 한 장 골라/ })
    expect(group.querySelectorAll('button')).toHaveLength(22)
    expect(screen.queryByRole('heading', { name: '오늘의 미션' })).not.toBeInTheDocument()
    for (const card of MAJOR_ARCANA) expect(screen.queryByText(card.name)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '카드 펼치기' })).toBeDisabled()
  })

  it('고른 자리의 카드로 오늘의 미션이 나오고 결과 제목으로 포커스가 옮겨 간다', async () => {
    renderAt('/mission')
    const user = setup()
    await choose(user)
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    await user.click(screen.getByRole('button', { name: '5번째 카드' }))
    const card = MAJOR_ARCANA[ORDER[4]]
    const expected = buildMission('2026-05-17', '건강', '도전', card.id)
    expect(screen.getByRole('heading', { level: 2, name: '오늘의 미션' })).toHaveFocus()
    expect(screen.getByText(expected.text)).toBeInTheDocument()
    expect(screen.getByText(new RegExp(`2026-05-17 · 건강 · 도전 · 약 30분 · 키워드 ${expected.keyword}`))).toBeInTheDocument()
    expect(screen.getByLabelText(`${card.id}번 ${card.name} 카드`)).toBeInTheDocument()
    // 결과에는 고른 카드의 이미지 한 장만 보인다
    const faces = document.querySelectorAll('figure img')
    expect(faces).toHaveLength(1)
    expect(faces[0].getAttribute('src')).toBe(`/tarot/00_Major/${TAROT_IMAGE_FILES[card.id]}`)
    expect(screen.getByRole('complementary', { name: '이용 안내' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: '카드를 골랐습니다' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '5번째 카드, 선택함' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('다른 자리를 고르면 다른 카드의 미션이 나온다', async () => {
    renderAt('/mission')
    const user = setup()
    await choose(user, '성장', /보통/)
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    await user.click(screen.getByRole('button', { name: '1번째 카드' }))
    expect(screen.getByLabelText(`${ORDER[0]}번 ${MAJOR_ARCANA[ORDER[0]].name} 카드`)).toBeInTheDocument()
    expect(ORDER[0]).not.toBe(ORDER[21])
  })

  it('다시 뽑기는 카드를 새로 섞어 펼치고 이전 결과를 지운다', async () => {
    const shuffleSpy = vi.spyOn(crypto, 'getRandomValues')
    renderAt('/mission')
    const user = setup()
    await choose(user)
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    await user.click(screen.getByRole('button', { name: '2번째 카드' }))
    const callsBefore = shuffleSpy.mock.calls.length
    await user.click(screen.getByRole('button', { name: '다시 뽑기' }))
    expect(shuffleSpy.mock.calls.length).toBeGreaterThan(callsBefore) // 새로 섞었다
    expect(screen.queryByRole('heading', { name: '오늘의 미션' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: '마음이 가는 카드를 한 장 골라 주세요' })).toBeInTheDocument()
    expect(document.querySelectorAll('button:disabled').length).toBe(1) // 카드 펼치기 버튼만 비활성
    await user.click(screen.getByRole('button', { name: '9번째 카드' }))
    expect(screen.getByRole('heading', { level: 2, name: '오늘의 미션' })).toBeInTheDocument()
  })

  it('분야나 난이도를 바꾸면 펼친 카드와 결과를 지운다', async () => {
    renderAt('/mission')
    const user = setup()
    await choose(user, '관계', /가볍게/)
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    await user.click(screen.getByRole('button', { name: '3번째 카드' }))
    expect(screen.getByRole('heading', { level: 2, name: '오늘의 미션' })).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: '휴식' }))
    expect(screen.queryByRole('heading', { name: '오늘의 미션' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: /카드를 한 장 골라/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '카드 펼치기' })).toBeEnabled()
  })

  it('키보드만으로 카드를 고를 수 있다(탭, 방향키, Enter)', async () => {
    renderAt('/mission')
    const user = setup()
    await choose(user)
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    const first = screen.getByRole('button', { name: '1번째 카드' })
    first.focus()
    await user.keyboard('{ArrowRight}{ArrowRight}')
    expect(screen.getByRole('button', { name: '3번째 카드' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByLabelText(`${ORDER[2]}번 ${MAJOR_ARCANA[ORDER[2]].name} 카드`)).toBeInTheDocument()
  })

  it('선택과 결과를 브라우저 저장소에 쓰지 않는다', async () => {
    const set = vi.spyOn(Storage.prototype, 'setItem')
    renderAt('/mission')
    const user = setup()
    await choose(user)
    await user.click(screen.getByRole('button', { name: '카드 펼치기' }))
    await user.click(screen.getByRole('button', { name: '4번째 카드' }))
    expect(set).not.toHaveBeenCalled()
  })

  it('"준비 중" 안내가 없다', () => {
    renderAt('/mission')
    expect(screen.queryByText(/준비 중/)).not.toBeInTheDocument()
  })
})
