/**
 * 22장 메이저 아르카나 정적 데이터 (요구사항 12.2).
 *
 * 외부 상태, 시각, 난수에 의존하지 않는 순수 데이터다. AWS SDK, Node, DOM을 쓰지 않는다.
 * `id`는 0(바보)부터 21(세계)까지의 카드 번호이고 배열 순서와 같다.
 */

export type CardId =
  | 0
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14
  | 15
  | 16
  | 17
  | 18
  | 19
  | 20
  | 21

export type MajorArcanaCard = {
  readonly id: CardId
  /** 한국어 카드 이름 */
  readonly name: string
  /** 한국어 키워드 3개 */
  readonly keywords: readonly [string, string, string]
}

export const MAJOR_ARCANA: readonly MajorArcanaCard[] = [
  { id: 0, name: '바보', keywords: ['시작', '자유', '모험'] },
  { id: 1, name: '마법사', keywords: ['의지', '창조', '실행'] },
  { id: 2, name: '여사제', keywords: ['직관', '고요', '내면'] },
  { id: 3, name: '여황제', keywords: ['풍요', '돌봄', '결실'] },
  { id: 4, name: '황제', keywords: ['질서', '책임', '안정'] },
  { id: 5, name: '교황', keywords: ['배움', '전통', '조언'] },
  { id: 6, name: '연인', keywords: ['선택', '조화', '교감'] },
  { id: 7, name: '전차', keywords: ['추진', '승리', '집중'] },
  { id: 8, name: '힘', keywords: ['용기', '인내', '온화함'] },
  { id: 9, name: '은둔자', keywords: ['성찰', '탐구', '고독'] },
  { id: 10, name: '운명의 수레바퀴', keywords: ['전환', '순환', '기회'] },
  { id: 11, name: '정의', keywords: ['균형', '공정', '판단'] },
  { id: 12, name: '매달린 사람', keywords: ['멈춤', '관점', '내려놓음'] },
  { id: 13, name: '죽음', keywords: ['끝맺음', '변화', '재탄생'] },
  { id: 14, name: '절제', keywords: ['조율', '회복', '균형'] },
  { id: 15, name: '악마', keywords: ['집착', '유혹', '속박'] },
  { id: 16, name: '탑', keywords: ['붕괴', '각성', '전환'] },
  { id: 17, name: '별', keywords: ['희망', '치유', '영감'] },
  { id: 18, name: '달', keywords: ['불안', '환상', '직감'] },
  { id: 19, name: '태양', keywords: ['활력', '명료', '성공'] },
  { id: 20, name: '심판', keywords: ['부활', '소명', '결단'] },
  { id: 21, name: '세계', keywords: ['완성', '통합', '성취'] },
]
