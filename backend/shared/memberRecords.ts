import type { FortuneCategory } from './tarot/fortune'
import type { CardId } from './tarot/majorArcana'
import type { GoalSource, MissionOrigin, RecordKind } from './memberContract'

/**
 * 저장되는 기록 항목의 타입과 키 접두사 (design 4.2, 4.3). 순수 타입과 상수만 둔다.
 * 공통 필드 `pk`, `sk`, `schemaVersion`, `expiresAt`은 저장소 계층의 몫이라 여기에 두지 않는다.
 */

/** 종류별 정렬 키 접두사. 조회, 커서 검증, 삭제가 이 표만 쓴다 (design 4.2). */
export const KIND_PREFIX = {
  archetype: 'ARCH#',
  mission: 'MSN#',
  goal: 'GOAL#',
  fortune: 'FORT#',
} as const satisfies Readonly<Record<RecordKind, string>>

/** 미션 상태. design에 있는 값만 쓰며 전이 정책(D-08)은 이 단계에서 정하지 않는다. */
export const MISSION_STATUSES = ['PROPOSED', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED'] as const
export type MissionStatus = (typeof MISSION_STATUSES)[number]

export const MISSION_FEEDBACK_FELT = ['EASY', 'FIT', 'HARD'] as const
export type MissionFeedbackFelt = (typeof MISSION_FEEDBACK_FELT)[number]

/** 목표 상태 (design 4.3.5, 2단계) */
export const GOAL_STATUSES = ['ACTIVE', 'ACHIEVED', 'ON_HOLD', 'ABANDONED'] as const
export type GoalStatus = (typeof GOAL_STATUSES)[number]

export type ArchetypeRecord = { cardId: CardId; achievedAt: string }

export type MissionRecord = {
  date: string
  cardId: CardId
  category: string
  difficulty: string
  origin: MissionOrigin
  status: MissionStatus
  statusChangedAt: string
  version: number
  feedback?: { felt: MissionFeedbackFelt }
}

export type GoalRecord = {
  title: string
  source: GoalSource
  status: GoalStatus
  statusChangedAt: string
  linkedMissionIds?: string[]
  version: number
}

export type FortuneRecord = { category: FortuneCategory; cardId: CardId; viewedAt: string }

export type RecordByKind = {
  archetype: ArchetypeRecord
  mission: MissionRecord
  goal: GoalRecord
  fortune: FortuneRecord
}
