export interface RouteDef {
  path: string
  title: string
}

export const MAIN_ROUTE: RouteDef = { path: '/', title: '메인' }

export const FEATURE_PATHS = {
  archetype: '/archetype',
  mission: '/mission',
  report: '/report',
  fortune: '/fortune',
} as const

export const NOT_FOUND_TITLE = '페이지를 찾을 수 없음'

export function formatTitle(pageTitle: string): string {
  return `${pageTitle} - ARCANA`
}
