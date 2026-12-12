import { describe, expect, it } from 'vitest'
import { MAIN_ROUTE, NOT_FOUND_TITLE, formatTitle } from '../routes'
import { FEATURES, FEATURE_ORDER, FORTUNE_CATEGORIES } from '../data/features'

describe('formatTitle', () => {
  it.each([
    ['나의 운명 아키타입', '나의 운명 아키타입 - ARCANA'],
    [MAIN_ROUTE.title, '메인 - ARCANA'],
    [NOT_FOUND_TITLE, '페이지를 찾을 수 없음 - ARCANA'],
  ])('formats %s', (title, expected) => {
    expect(formatTitle(title)).toBe(expected)
  })
})

describe('feature order and categories', () => {
  it('keeps FEATURE_ORDER as archetype, mission, report, fortune', () => {
    expect(FEATURE_ORDER).toEqual(['archetype', 'mission', 'report', 'fortune'])
  })

  it('keeps FORTUNE_CATEGORIES in order with length 5', () => {
    expect([...FORTUNE_CATEGORIES]).toEqual([
      '연애운',
      '금전운',
      '학업운',
      '진로운',
      '대인관계운',
    ])
    expect(FORTUNE_CATEGORIES).toHaveLength(5)
  })
})

describe('feature text limits', () => {
  it.each(FEATURE_ORDER)('%s respects length limits and is non-empty', (key) => {
    const f = FEATURES[key]
    const within = (s: string, max: number) => {
      expect(s.length).toBeGreaterThanOrEqual(1)
      expect(s.length).toBeLessThanOrEqual(max)
    }
    within(f.entryTitle, 20)
    within(f.entryDescription, 120)
    within(f.placeholderDescription, 200)
    within(f.navLabel, 30)
    within(f.pageTitle, 30)
  })

  it.each(FEATURE_ORDER)('%s has art.label of 1~150 chars', (key) => {
    const label = FEATURES[key].art.label
    expect(label.length).toBeGreaterThanOrEqual(1)
    expect(label.length).toBeLessThanOrEqual(150)
  })
})

describe('variant classification', () => {
  it('has 2 core (archetype, mission) and 2 secondary (report, fortune)', () => {
    const core = FEATURE_ORDER.filter((k) => FEATURES[k].variant === 'core')
    const secondary = FEATURE_ORDER.filter(
      (k) => FEATURES[k].variant === 'secondary',
    )
    expect(core).toEqual(['archetype', 'mission'])
    expect(secondary).toEqual(['report', 'fortune'])
  })
})
