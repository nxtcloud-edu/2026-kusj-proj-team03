import { cleanup, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { MAJOR_ARCANA } from '../../../backend/shared/tarot/majorArcana'
import { ARCHETYPE_QUESTIONS } from '../../data/archetypeQuestions'
import { ARCHETYPE_READINGS } from '../../data/archetypeReadings'
import { TAROT_IMAGE_FILES } from '../../data/tarotImages'
import { pickArchetype } from '../../lib/archetype'
import { renderAt } from './helpers'

afterEach(cleanup)

async function answerAll(choices: number[]) {
  const user = userEvent.setup()
  for (let i = 0; i < choices.length; i++) {
    const q = ARCHETYPE_QUESTIONS[i]
    await user.click(screen.getByRole('radio', { name: q.options[choices[i]].label }))
    await user.click(screen.getByRole('button', { name: i === choices.length - 1 ? '결과 보기' : '다음' }))
  }
  return user
}

describe('ArchetypePage', () => {
  it('첫 질문과 진행 상황을 보여 주고 답을 고르기 전에는 다음으로 갈 수 없다', () => {
    renderAt('/archetype')
    expect(screen.getByRole('heading', { level: 1, name: '나의 운명 아키타입' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: ARCHETYPE_QUESTIONS[0].prompt })).toBeInTheDocument()
    expect(screen.getByText(`질문 1 / ${ARCHETYPE_QUESTIONS.length}`)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '다음' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '이전' })).toBeDisabled()
    expect(screen.getAllByRole('radio')).toHaveLength(4)
  })

  it('다음 질문으로 넘어가면 포커스가 새 질문 제목으로 옮겨 가고, 이전으로 돌아오면 고른 답이 남아 있다', async () => {
    renderAt('/archetype')
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: ARCHETYPE_QUESTIONS[0].options[2].label }))
    await user.click(screen.getByRole('button', { name: '다음' }))
    expect(screen.getByRole('heading', { level: 2, name: ARCHETYPE_QUESTIONS[1].prompt })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: '이전' }))
    expect(screen.getByRole('radio', { name: ARCHETYPE_QUESTIONS[0].options[2].label })).toBeChecked()
  })

  it('마지막 질문에서는 결과 보기가 나오고, 결과는 점수 계산과 같은 카드와 해석을 보여 준다', async () => {
    const choices = [0, 1, 2, 3, 0, 1, 2]
    renderAt('/archetype')
    await answerAll(choices)
    const card = MAJOR_ARCANA[pickArchetype(choices)]
    const reading = ARCHETYPE_READINGS[card.id]
    expect(screen.getByRole('heading', { level: 2, name: `${card.name}, ${reading.title}` })).toBeInTheDocument()
    expect(screen.getByText(reading.summary)).toBeInTheDocument()
    expect(screen.getByText(reading.tryThis)).toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: '이용 안내' })).toBeInTheDocument()
    expect(screen.getByLabelText(`${card.id}번 ${card.name} 카드`)).toBeInTheDocument()
    const faces = document.querySelectorAll('figure img')
    expect(faces).toHaveLength(1)
    expect(faces[0].getAttribute('src')).toBe(`/tarot/00_Major/${TAROT_IMAGE_FILES[card.id]}`)
  })

  it('같은 답이면 항상 같은 결과이고, 다시 해 보기는 처음 질문으로 돌아간다', async () => {
    const choices = [3, 3, 3, 3, 3, 3, 3]
    renderAt('/archetype')
    const user = await answerAll(choices)
    const first = screen.getByRole('heading', { level: 2 }).textContent
    await user.click(screen.getByRole('button', { name: '다시 해 보기' }))
    expect(screen.getByText(`질문 1 / ${ARCHETYPE_QUESTIONS.length}`)).toBeInTheDocument()
    expect(screen.getAllByRole('radio').every((r) => !(r as HTMLInputElement).checked)).toBe(true)
    await answerAll(choices)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(first)
  })

  it('답과 결과를 브라우저 저장소에 쓰지 않는다', async () => {
    const { vi } = await import('vitest')
    const set = vi.spyOn(Storage.prototype, 'setItem')
    renderAt('/archetype')
    await answerAll([0, 0, 0, 0, 0, 0, 0])
    expect(set).not.toHaveBeenCalled()
    set.mockRestore()
  })

  it('"준비 중" 안내가 없다', () => {
    renderAt('/archetype')
    expect(screen.queryByText(/준비 중/)).not.toBeInTheDocument()
  })
})
