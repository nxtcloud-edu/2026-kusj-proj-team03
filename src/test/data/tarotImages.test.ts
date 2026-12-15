import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MAJOR_ARCANA } from '../../../backend/shared/tarot/majorArcana'
import { CARD_ASPECT } from '../../lib/fanLayout'
import { TAROT_IMAGE_ASPECT, TAROT_IMAGE_DIR, TAROT_IMAGE_FILES, tarotImageUrl } from '../../data/tarotImages'

// Vite가 `new URL(..., import.meta.url)`을 바꾸지 않도록 기준 주소를 변수로 넘긴다.
const baseUrl = import.meta.url
const publicDir = fileURLToPath(new URL('../../../public', baseUrl))
const imageDir = join(publicDir, 'tarot', '00_Major')

/** JPEG 헤더에서 크기를 읽는다(SOF 마커). */
function jpegSize(path: string): { width: number; height: number } | null {
  const d = readFileSync(path)
  if (d[0] !== 0xff || d[1] !== 0xd8) return null
  let i = 2
  while (i + 9 < d.length) {
    if (d[i] !== 0xff) {
      i += 1
      continue
    }
    const marker = d[i + 1]
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) return { height: d.readUInt16BE(i + 5), width: d.readUInt16BE(i + 7) }
    i += 2 + d.readUInt16BE(i + 2)
  }
  return null
}

describe('카드 이미지 목록', () => {
  it('22장 모두 있고 카드 번호마다 파일이 하나다', () => {
    expect(Object.keys(TAROT_IMAGE_FILES).map(Number).sort((a, b) => a - b)).toEqual(MAJOR_ARCANA.map((c) => c.id))
    expect(new Set(Object.values(TAROT_IMAGE_FILES)).size).toBe(22)
  })

  it('파일 이름 앞의 두 자리 번호가 카드 번호와 같다', () => {
    for (const card of MAJOR_ARCANA) {
      expect(TAROT_IMAGE_FILES[card.id].startsWith(`${String(card.id).padStart(2, '0')}_`), `${card.id} ${card.name}`).toBe(true)
      expect(TAROT_IMAGE_FILES[card.id]).toMatch(/\.jpg$/)
    }
  })

  it('주소는 /tarot/00_Major/ 아래 파일 이름이다', () => {
    expect(TAROT_IMAGE_DIR).toBe('/tarot/00_Major')
    expect(tarotImageUrl(0)).toBe('/tarot/00_Major/00_The_Fool.jpg')
    expect(tarotImageUrl(21)).toBe('/tarot/00_Major/21_The_World.jpg')
    expect(() => tarotImageUrl(22 as never)).toThrow()
  })

  it('카드 뒷면 비율이 앞면 이미지 비율과 같다', () => {
    expect(TAROT_IMAGE_ASPECT).toBeCloseTo(2000 / 1200, 10)
    expect(CARD_ASPECT).toBeCloseTo(TAROT_IMAGE_ASPECT, 10)
  })
})

describe('public/tarot 폴더', () => {
  it('00_Major 폴더만 있다(마이너 아르카나 등 다른 폴더는 없다)', () => {
    expect(readdirSync(join(publicDir, 'tarot'))).toEqual(['00_Major'])
  })

  it('00_Major에는 목록에 있는 22개 파일만 있다', () => {
    expect(readdirSync(imageDir).sort()).toEqual(Object.values(TAROT_IMAGE_FILES).sort())
  })

  it.each(MAJOR_ARCANA.map((c) => [c.id, c.name] as const))('%i %s: 파일이 있고 유효한 1200x2000 JPEG이며 비어 있지 않다', (id) => {
    const file = join(imageDir, TAROT_IMAGE_FILES[id as keyof typeof TAROT_IMAGE_FILES])
    expect(existsSync(file)).toBe(true)
    expect(statSync(file).size).toBeGreaterThan(100 * 1024)
    expect(jpegSize(file)).toEqual({ width: 1200, height: 2000 })
  })

  it('이미지 전체 용량이 배포에 부담이 되지 않는 범위다(30MB 이하)', () => {
    const total = readdirSync(imageDir).reduce((sum, f) => sum + statSync(join(imageDir, f)).size, 0)
    expect(total).toBeLessThan(30 * 1024 * 1024)
  })
})
