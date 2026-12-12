import { FEATURE_PATHS } from '../routes'

export type FeatureKey = 'archetype' | 'mission' | 'report' | 'fortune'

export type CardArtName =
  | 'archetype'
  | 'mission'
  | 'report'
  | 'fortune'
  | 'intro-1'
  | 'intro-2'

export interface FeatureMeta {
  key: FeatureKey
  path: string
  navLabel: string
  entryTitle: string
  entryDescription: string
  pageTitle: string
  placeholderDescription: string
  variant: 'core' | 'secondary'
  art: { name: CardArtName; label: string }
}

export interface NavItem {
  path: string
  label: string
}

export const FEATURES: Record<FeatureKey, FeatureMeta> = {
  archetype: {
    key: 'archetype',
    path: FEATURE_PATHS.archetype,
    navLabel: '나의 운명 아키타입',
    entryTitle: '나의 운명 아키타입',
    entryDescription:
      '간단한 질문에 답하면 22장의 메이저 아르카나 중 나를 상징하는 카드를 알려 드립니다.',
    pageTitle: '나의 운명 아키타입',
    placeholderDescription:
      '간단한 질문에 답하면 22장의 메이저 아르카나 카드 중 나를 상징하는 한 장을 알려 주는 기능입니다. 현재 준비 중입니다.',
    variant: 'core',
    art: {
      name: 'archetype',
      label: '나의 운명 아키타입을 상징하는 메이저 아르카나 타로 카드 그림',
    },
  },
  mission: {
    key: 'mission',
    path: FEATURE_PATHS.mission,
    navLabel: '오늘의 운명 미션',
    entryTitle: '오늘의 운명 미션',
    entryDescription:
      '타로 카드를 한 장 뽑으면 그 키워드에 맞는 오늘의 미션을 드립니다. 미션 분야와 난이도도 직접 고를 수 있습니다.',
    pageTitle: '오늘의 운명 미션',
    placeholderDescription:
      '타로 카드를 한 장 뽑으면 카드 키워드에 맞는 하루 미션을 받는 기능입니다. 미션 분야와 난이도를 고를 수 있습니다. 현재 준비 중입니다.',
    variant: 'core',
    art: {
      name: 'mission',
      label: '오늘의 운명 미션을 뽑는 타로 카드 그림',
    },
  },
  report: {
    key: 'report',
    path: FEATURE_PATHS.report,
    navLabel: 'AI 신년 리포트',
    entryTitle: 'AI 신년 리포트',
    entryDescription:
      '올해의 성과, 아쉬움, 새해 목표를 입력하면 AI가 새로운 목표와 실천 과제를 추천합니다.',
    pageTitle: 'AI 신년 리포트',
    placeholderDescription:
      '올해의 성과, 아쉬움, 새해 목표를 입력하면 AI가 새로운 목표와 실천 과제를 추천하는 기능입니다. 현재 준비 중입니다.',
    variant: 'secondary',
    art: {
      name: 'report',
      label: 'AI 신년 리포트를 상징하는 타로 카드 그림',
    },
  },
  fortune: {
    key: 'fortune',
    path: FEATURE_PATHS.fortune,
    navLabel: '타로 운세',
    entryTitle: '타로 운세',
    entryDescription:
      '연애운, 금전운, 학업운, 진로운, 대인관계운 다섯 분야의 고민을 적으면 타로로 풀어 드립니다.',
    pageTitle: '타로 운세',
    placeholderDescription:
      '연애운, 금전운, 학업운, 진로운, 대인관계운 다섯 분야 중 궁금한 고민을 적으면 타로 운세로 풀어 주는 기능입니다. 현재 준비 중입니다.',
    variant: 'secondary',
    art: {
      name: 'fortune',
      label: '타로 운세를 상징하는 타로 카드 그림',
    },
  },
}

export const FEATURE_ORDER: FeatureKey[] = [
  'archetype',
  'mission',
  'report',
  'fortune',
]

export const FORTUNE_CATEGORIES = [
  '연애운',
  '금전운',
  '학업운',
  '진로운',
  '대인관계운',
] as const
