import type { CardId } from '../../backend/shared/tarot/majorArcana'

/**
 * 아키타입 질문과 선택지. 선택지마다 연결된 카드 목록을 가지며, 앞의 두 장은 가중치 2, 나머지는 1이다.
 * 질문 수와 문구, 카드 연결은 초안이다. 팀이 바꾸려면 이 파일만 고치고 테스트(모든 카드 도달 가능)를 다시 돌린다.
 */

export type ArchetypeOption = {
  label: string
  cards: readonly CardId[]
}

export type ArchetypeQuestion = {
  id: string
  prompt: string
  options: readonly [ArchetypeOption, ArchetypeOption, ArchetypeOption, ArchetypeOption]
}

export const ARCHETYPE_QUESTIONS: readonly ArchetypeQuestion[] = [
  {
    id: 'start',
    prompt: '낯선 일을 맡게 되었어요. 가장 먼저 하는 행동은?',
    options: [
      { label: '일단 부딪혀 보면서 배운다', cards: [0, 1, 7, 19, 10, 16] },
      { label: '해야 할 일을 정리하고 순서를 세운다', cards: [4, 11, 5, 21, 14, 20] },
      { label: '혼자 조용히 자료를 찾아 이해한다', cards: [9, 2, 5, 12, 18, 8] },
      { label: '함께할 사람부터 찾아 이야기를 나눈다', cards: [6, 3, 17, 14, 10, 13] },
    ],
  },
  {
    id: 'role',
    prompt: '친구들 사이에서 나는 주로 어떤 사람인가요?',
    options: [
      { label: '분위기를 살리는 활력 담당', cards: [19, 0, 10, 6, 17, 15] },
      { label: '주변을 든든하게 챙기는 사람', cards: [3, 4, 8, 14, 11, 21] },
      { label: '조용히 듣고 깊이 헤아리는 사람', cards: [2, 9, 12, 18, 5, 13] },
      { label: '방향을 정하고 앞에서 이끄는 사람', cards: [1, 7, 20, 4, 16, 11] },
    ],
  },
  {
    id: 'trouble',
    prompt: '일이 뜻대로 풀리지 않을 때 나는?',
    options: [
      { label: '잠시 멈추고 다른 관점에서 다시 본다', cards: [12, 2, 14, 9, 17, 18] },
      { label: '방식을 완전히 바꿔 새로 시작한다', cards: [16, 13, 10, 0, 1, 15] },
      { label: '끝까지 버티며 밀고 나간다', cards: [7, 8, 4, 19, 20, 11] },
      { label: '주변에 도움을 청하고 위로를 받는다', cards: [3, 6, 17, 5, 14, 21] },
    ],
  },
  {
    id: 'rest',
    prompt: '쉬는 날, 가장 끌리는 하루는?',
    options: [
      { label: '가 보지 않은 곳을 돌아다니는 하루', cards: [0, 10, 19, 7, 1, 16] },
      { label: '맛있는 음식과 편안한 집에서 보내는 하루', cards: [3, 15, 6, 14, 4, 21] },
      { label: '책을 읽거나 혼자 산책하는 하루', cards: [9, 2, 5, 12, 18, 17] },
      { label: '의미 있는 일에 시간을 쓰는 하루', cards: [20, 11, 8, 13, 21, 5] },
    ],
  },
  {
    id: 'fear',
    prompt: '내가 가장 피하고 싶은 상황은?',
    options: [
      { label: '제자리에 머물며 아무것도 이루지 못하는 것', cards: [7, 19, 1, 0, 20, 10] },
      { label: '소중한 사람과 관계가 어긋나는 것', cards: [6, 3, 14, 17, 8, 15] },
      { label: '상황을 통제하지 못하고 혼란에 빠지는 것', cards: [4, 11, 16, 18, 13, 9] },
      { label: '내가 가는 길이 맞는지 계속 흔들리는 것', cards: [2, 12, 18, 5, 21, 17] },
    ],
  },
  {
    id: 'future',
    prompt: '10년 뒤, 어떤 모습이면 좋겠나요?',
    options: [
      { label: '내 분야에서 사람들을 이끄는 사람', cards: [1, 4, 7, 20, 19, 11] },
      { label: '따뜻한 사람들과 안정된 일상을 가꾸는 사람', cards: [3, 6, 8, 14, 21, 5] },
      { label: '한 가지를 깊이 파고든 전문가', cards: [9, 2, 5, 12, 18, 13] },
      { label: '자유롭게 여러 곳을 오가며 사는 사람', cards: [0, 10, 17, 15, 16, 19] },
    ],
  },
  {
    id: 'decide',
    prompt: '중요한 결정을 할 때 가장 먼저 따지는 것은?',
    options: [
      { label: '마음속 직감이 가리키는 방향', cards: [2, 18, 0, 17, 6, 16] },
      { label: '논리와 공정함', cards: [11, 4, 5, 9, 21, 14] },
      { label: '함께하는 사람들과 내 마음', cards: [6, 3, 8, 17, 15, 14] },
      { label: '책임질 수 있는 결과', cards: [4, 7, 20, 11, 13, 21] },
    ],
  },
]
