import type { CardId } from '../../backend/shared/tarot/majorArcana'
import { ARCHETYPE_QUESTIONS } from '../data/archetypeQuestions'
import type { ArchetypeQuestion } from '../data/archetypeQuestions'

/** 각 질문에 고른 선택지의 번호(0..3). 질문 순서와 같다. */
export type ArchetypeAnswers = readonly number[]

const CARD_COUNT = 22

/** 선택지의 앞 두 장은 가중치 2, 나머지는 1이다. */
const HEAD_WEIGHT = 2
const HEAD_COUNT = 2

export function isCompleteAnswers(answers: ArchetypeAnswers, questions: readonly ArchetypeQuestion[] = ARCHETYPE_QUESTIONS): boolean {
  return answers.length === questions.length && answers.every((a, i) => Number.isInteger(a) && a >= 0 && a < questions[i].options.length)
}

const weightAt = (index: number) => (index < HEAD_COUNT ? HEAD_WEIGHT : 1)

/**
 * 카드가 모든 선택지에서 받을 수 있는 가중치의 합. 자주 등장하는 카드가 늘 이기지 않도록 점수를 이 값으로 나눈다.
 */
function exposure(questions: readonly ArchetypeQuestion[]): number[] {
  const total = new Array<number>(CARD_COUNT).fill(0)
  for (const q of questions) {
    for (const option of q.options) option.cards.forEach((card, i) => (total[card] += weightAt(i)))
  }
  return total
}

/** 카드별 점수(등장 빈도로 보정). 답이 모자라거나 범위 밖이면 오류다. */
export function scoreAnswers(answers: ArchetypeAnswers, questions: readonly ArchetypeQuestion[] = ARCHETYPE_QUESTIONS): number[] {
  if (!isCompleteAnswers(answers, questions)) throw new Error('incomplete answers')
  const raw = new Array<number>(CARD_COUNT).fill(0)
  answers.forEach((choice, q) => {
    questions[q].options[choice].cards.forEach((card, i) => {
      raw[card] += weightAt(i)
    })
  })
  const seen = exposure(questions)
  // 한 번도 등장하지 않는 카드는 0점이다(0으로 나누지 않는다).
  return raw.map((score, card) => (seen[card] === 0 ? 0 : score / seen[card]))
}

/**
 * 가장 점수가 높은 카드를 고른다. 같은 점수가 여럿이면 선택 번호의 합으로 그중 하나를 정한다.
 * 같은 답이면 항상 같은 카드이고 난수와 날짜를 쓰지 않는다.
 */
export function pickArchetype(answers: ArchetypeAnswers, questions: readonly ArchetypeQuestion[] = ARCHETYPE_QUESTIONS): CardId {
  const scores = scoreAnswers(answers, questions)
  const best = Math.max(...scores)
  const tied = scores.flatMap((s, id) => (s === best ? [id as CardId] : []))
  const salt = answers.reduce((sum, a, i) => sum + a * (i + 1), 0)
  return tied[salt % tied.length]
}
