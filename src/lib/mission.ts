import { MAJOR_ARCANA } from '../../backend/shared/tarot/majorArcana'
import type { MajorArcanaCard } from '../../backend/shared/tarot/majorArcana'
import { MISSION_CATEGORIES, MISSION_DIFFICULTIES, MISSION_MINUTES, MISSION_TEMPLATES } from '../data/missionTemplates'
import type { MissionCategory, MissionDifficulty } from '../data/missionTemplates'

export type Mission = {
  date: string
  category: MissionCategory
  difficulty: MissionDifficulty
  card: MajorArcanaCard
  keyword: string
  minutes: number
  text: string
}

export function isMissionCategory(v: unknown): v is MissionCategory {
  return typeof v === 'string' && (MISSION_CATEGORIES as readonly string[]).includes(v)
}
export function isMissionDifficulty(v: unknown): v is MissionDifficulty {
  return typeof v === 'string' && (MISSION_DIFFICULTIES as readonly string[]).includes(v)
}

/** 달력에 있는 `YYYY-MM-DD`만 허용한다. */
export function isDateKey(v: unknown): v is string {
  if (typeof v !== 'string') return false
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.toISOString().slice(0, 10) === v
}

/** 사용자의 현지 날짜를 `YYYY-MM-DD`로 돌려준다. */
export function localDateKey(now: Date = new Date()): string {
  const y = String(now.getFullYear()).padStart(4, '0')
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** FNV-1a 32비트. 난수 없이 같은 입력에 같은 값을 돌려준다. */
function hash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** 사용자가 고른 카드와 날짜, 분야, 난이도로 미션을 만든다. 같은 카드와 선택이면 같은 미션이다. */
export function buildMission(date: string, category: MissionCategory, difficulty: MissionDifficulty, cardId: number): Mission {
  if (!isDateKey(date) || !isMissionCategory(category) || !isMissionDifficulty(difficulty)) throw new Error('invalid mission input')
  const card = MAJOR_ARCANA.find((c) => c.id === cardId)
  if (!card) throw new Error('invalid card')
  const keyword = card.keywords[hash(`${date}|${card.id}`) % card.keywords.length]
  const template = MISSION_TEMPLATES[category][difficulty][card.id % 3]
  return { date, category, difficulty, card, keyword, minutes: MISSION_MINUTES[difficulty], text: template.replaceAll('{kw}', keyword) }
}
