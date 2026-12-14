import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MISSION_CATEGORIES, MISSION_DIFFICULTIES } from '../../data/missionTemplates'
import { buildMission } from '../../lib/mission'
import { renderAt } from './helpers'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 4, 17, 10, 0, 0))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('MissionPage', () => {
  it('분야 5개와 난이도 3개를 고르게 하고, 둘 다 고르기 전에는 카드 뽑기가 막혀 있다', async () => {
    renderAt('/mission')
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    expect(screen.getAllByRole('radio')).toHaveLength(MISSION_CATEGORIES.length + MISSION_DIFFICULTIES.length)
    expect(screen.getByRole('button', { name: '카드 뽑기' })).toBeDisabled()
    await user.click(screen.getByRole('radio', { name: '학업' }))
    expect(screen.getByRole('button', { name: '카드 뽑기' })).toBeDisabled()
    await user.click(screen.getByRole('radio', { name: /보통/ }))
    expect(screen.getByRole('button', { name: '카드 뽑기' })).toBeEnabled()
  })

  it('뽑으면 오늘 날짜 기준 미션과 카드가 나오고 같은 선택은 같은 결과다', async () => {
    renderAt('/mission')
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(screen.getByRole('radio', { name: '건강' }))
    await user.click(screen.getByRole('radio', { name: /도전/ }))
    await user.click(screen.getByRole('button', { name: '카드 뽑기' }))
    const expected = buildMission('2026-05-17', '건강', '도전')
    expect(screen.getByRole('heading', { level: 2, name: '오늘의 미션' })).toBeInTheDocument()
    expect(screen.getByText(expected.text)).toBeInTheDocument()
    expect(screen.getByText(new RegExp(`2026-05-17 · 건강 · 도전 · 약 30분 · 키워드 ${expected.keyword}`))).toBeInTheDocument()
    expect(screen.getByLabelText(`${expected.card.id}번 ${expected.card.name} 카드`)).toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: '이용 안내' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '카드 뽑기' }))
    expect(screen.getByText(expected.text)).toBeInTheDocument()
  })

  it('분야나 난이도를 바꾸면 이전 결과를 지운다', async () => {
    renderAt('/mission')
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(screen.getByRole('radio', { name: '관계' }))
    await user.click(screen.getByRole('radio', { name: /가볍게/ }))
    await user.click(screen.getByRole('button', { name: '카드 뽑기' }))
    expect(screen.getByRole('heading', { level: 2, name: '오늘의 미션' })).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: '휴식' }))
    expect(screen.queryByRole('heading', { level: 2, name: '오늘의 미션' })).not.toBeInTheDocument()
  })

  it('방향키로 분야를 바꿀 수 있다(실제 라디오 입력)', async () => {
    renderAt('/mission')
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await user.click(screen.getByRole('radio', { name: '학업' }))
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('radio', { name: '관계' })).toBeChecked()
  })

  it('"준비 중" 안내가 없다', () => {
    renderAt('/mission')
    expect(screen.queryByText(/준비 중/)).not.toBeInTheDocument()
  })
})
