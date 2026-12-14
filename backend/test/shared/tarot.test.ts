import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FORTUNE, FORTUNE_CATEGORIES, getFortune } from '../../shared/tarot/fortune'
import type { CardFortune, FortuneCategory } from '../../shared/tarot/fortune'
import { MAJOR_ARCANA } from '../../shared/tarot/majorArcana'
import type { CardId, MajorArcanaCard } from '../../shared/tarot/majorArcana'

// Requirements 12.2, 12.5: 22장 메이저 아르카나와 22 x 5 = 110개 운세 문구

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const REPO_DIR = join(BACKEND_DIR, '..')

const EXPECTED_NAMES = [
  '바보',
  '마법사',
  '여사제',
  '여황제',
  '황제',
  '교황',
  '연인',
  '전차',
  '힘',
  '은둔자',
  '운명의 수레바퀴',
  '정의',
  '매달린 사람',
  '죽음',
  '절제',
  '악마',
  '탑',
  '별',
  '달',
  '태양',
  '심판',
  '세계',
]

const CARD_IDS: CardId[] = MAJOR_ARCANA.map((card) => card.id)

const allFortunes = CARD_IDS.flatMap((id) =>
  FORTUNE_CATEGORIES.map((category) => ({ id, category, text: FORTUNE[id][category] })),
)

describe('MAJOR_ARCANA (22장)', () => {
  it('정확히 22장이다', () => {
    expect(MAJOR_ARCANA).toHaveLength(22)
  })

  it('id는 0부터 21까지 순서대로이고 배열 위치와 같다', () => {
    expect(MAJOR_ARCANA.map((card) => card.id)).toEqual(Array.from({ length: 22 }, (_, i) => i))
    MAJOR_ARCANA.forEach((card, index) => expect(card.id).toBe(index))
  })

  it('id와 이름이 중복되지 않는다', () => {
    expect(new Set(MAJOR_ARCANA.map((card) => card.id)).size).toBe(22)
    expect(new Set(MAJOR_ARCANA.map((card) => card.name)).size).toBe(22)
  })

  it('번호와 이름의 대응이 전통적인 메이저 아르카나 순서와 같다', () => {
    expect(MAJOR_ARCANA.map((card) => card.name)).toEqual(EXPECTED_NAMES)
  })

  it('모든 카드가 같은 구조(id, name, keywords)이고 필수 값이 비어 있지 않다', () => {
    for (const card of MAJOR_ARCANA) {
      expect(Object.keys(card).sort(), card.name).toEqual(['id', 'keywords', 'name'])
      expect(typeof card.id).toBe('number')
      expect(card.name.trim(), String(card.id)).not.toBe('')
      expect(card.name).toBe(card.name.trim())
    }
  })

  it('키워드는 카드마다 정확히 3개이고 비어 있지 않으며 서로 다르다', () => {
    for (const card of MAJOR_ARCANA) {
      expect(card.keywords, card.name).toHaveLength(3)
      for (const keyword of card.keywords) {
        expect(keyword.trim(), `${card.name}: ${keyword}`).not.toBe('')
        expect(keyword).toBe(keyword.trim())
        expect(keyword).toMatch(/^[가-힣]+$/)
      }
      expect(new Set(card.keywords).size, card.name).toBe(3)
    }
  })

  it('데이터는 외부 상태에 의존하지 않아 같은 값을 반복해서 돌려준다', () => {
    const snapshot = JSON.stringify(MAJOR_ARCANA)
    expect(JSON.stringify(MAJOR_ARCANA)).toBe(snapshot)
    expect(JSON.parse(snapshot)).toEqual(MAJOR_ARCANA)
  })
})

describe('FORTUNE (22 x 5 = 110)', () => {
  it('운세 분야는 다섯 개이고 프런트엔드의 FORTUNE_CATEGORIES와 같다', () => {
    expect([...FORTUNE_CATEGORIES]).toEqual(['연애운', '금전운', '학업운', '진로운', '대인관계운'])

    const source = readFileSync(join(REPO_DIR, 'src', 'data', 'features.ts'), 'utf8')
    const block = /export const FORTUNE_CATEGORIES = \[([\s\S]*?)\] as const/.exec(source)
    expect(block).not.toBeNull()
    const frontend = [...(block as RegExpExecArray)[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
    expect(frontend).toEqual([...FORTUNE_CATEGORIES])
  })

  it('카드 22장 모두에 대해 항목이 있고 그 밖의 카드는 없다', () => {
    expect(Object.keys(FORTUNE).map(Number).sort((a, b) => a - b)).toEqual(CARD_IDS)
  })

  it('모든 카드가 정확히 다섯 분야의 문구를 같은 구조로 가진다', () => {
    for (const id of CARD_IDS) {
      expect(Object.keys(FORTUNE[id]).sort(), `카드 ${id}`).toEqual([...FORTUNE_CATEGORIES].sort())
    }
  })

  it('전수 검사: 110개 조합이 모두 비어 있지 않은 문자열이다', () => {
    expect(allFortunes).toHaveLength(110)
    for (const { id, category, text } of allFortunes) {
      const label = `${MAJOR_ARCANA[id].name}/${category}`
      expect(typeof text, label).toBe('string')
      expect(text.trim(), label).not.toBe('')
      expect(text, label).toBe(text.trim())
    }
  })

  it('문구는 한국어로 짧게 쓰였다(한글 포함, 15~120자, 마침표로 끝남, 자리 표시자 없음)', () => {
    for (const { id, category, text } of allFortunes) {
      const label = `${MAJOR_ARCANA[id].name}/${category}`
      expect(text, label).toMatch(/[가-힣]/)
      expect(Array.from(text).length, label).toBeGreaterThanOrEqual(15)
      expect(Array.from(text).length, label).toBeLessThanOrEqual(120)
      expect(text, label).toMatch(/[.?]$/)
      expect(text, label).not.toMatch(/TODO|TBD|undefined|null|lorem|\{\{|\}\}|\$\{/i)
    }
  })

  it('110개 문구가 서로 모두 다르다', () => {
    expect(new Set(allFortunes.map((f) => f.text)).size).toBe(110)
  })

  it('같은 분야의 문구는 카드마다 다르고, 같은 카드의 분야별 문구도 서로 다르다', () => {
    for (const category of FORTUNE_CATEGORIES) {
      expect(new Set(CARD_IDS.map((id) => FORTUNE[id][category])).size, category).toBe(22)
    }
    for (const id of CARD_IDS) {
      expect(new Set(FORTUNE_CATEGORIES.map((category) => FORTUNE[id][category])).size, `카드 ${id}`).toBe(5)
    }
  })

  it('getFortune은 FORTUNE의 값을 그대로 돌려준다(110개 모두)', () => {
    for (const { id, category, text } of allFortunes) {
      expect(getFortune(id, category), `${id}/${category}`).toBe(text)
    }
  })

  it('데이터는 외부 상태에 의존하지 않아 같은 값을 반복해서 돌려준다', () => {
    const snapshot = JSON.stringify(FORTUNE)
    expect(JSON.stringify(FORTUNE)).toBe(snapshot)
    for (const id of CARD_IDS) {
      expect(getFortune(id, '연애운')).toBe(getFortune(id, '연애운'))
    }
  })
})

describe('타입 호환', () => {
  it('MAJOR_ARCANA와 FORTUNE이 같은 CardId와 분야 타입을 쓴다(컴파일 시점 확인)', () => {
    const card: MajorArcanaCard = MAJOR_ARCANA[0]
    const fortune: CardFortune = FORTUNE[card.id]
    const category: FortuneCategory = FORTUNE_CATEGORIES[0]
    const text: string = fortune[category]
    expect(text).toBe(getFortune(card.id, category))
  })
})

describe('순수성', () => {
  it('tarot 소스는 다른 모듈을 import하지 않거나 같은 폴더의 타입만 import한다', () => {
    for (const file of ['majorArcana.ts', 'fortune.ts']) {
      const source = readFileSync(join(BACKEND_DIR, 'shared', 'tarot', file), 'utf8')
      const imports = [...source.matchAll(/^import .* from '([^']+)'/gm)].map((m) => m[1])
      for (const specifier of imports) expect(specifier, file).toBe('./majorArcana')
      expect(source, file).not.toMatch(/Date\.now|new Date|Math\.random|process\.|globalThis|@aws-sdk|node:/)
    }
  })
})
