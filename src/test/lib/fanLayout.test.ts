import { describe, expect, it } from 'vitest'
import {
  CARD_ASPECT,
  FAN_CARD_MAX_WIDTH,
  FAN_CARD_MIN_WIDTH,
  FAN_CONFIGS,
  FAN_PAD_TOP,
  FAN_PAD_X,
  cardBounds,
  computeFanLayout,
  distribute,
} from '../../lib/fanLayout'

const WIDTHS = [280, 320, 375, 414, 560, 640, 768, 899, 900, 1024, 1152, 1440, 2000]
const center = (l: ReturnType<typeof computeFanLayout>, i: number) => ({ x: l.cards[i].x + l.cardWidth / 2, y: l.cards[i].y + l.cardHeight / 2 })

describe('distribute', () => {
  it('줄에 고르게 나누고 합이 장수와 같다', () => {
    expect(distribute(22, 1)).toEqual([22])
    expect(distribute(22, 2)).toEqual([11, 11])
    expect(distribute(22, 4)).toEqual([6, 6, 5, 5])
    expect(distribute(3, 5)).toEqual([1, 1, 1])
    for (let n = 1; n <= 30; n++) for (let r = 1; r <= 6; r++) expect(distribute(n, r).reduce((a, b) => a + b, 0)).toBe(n)
  })
  it('잘못된 값은 거부한다', () => {
    expect(() => distribute(0, 1)).toThrow()
    expect(() => distribute(5, 0)).toThrow()
    expect(() => distribute(1.5, 1)).toThrow()
  })
})

describe('computeFanLayout: 줄 수와 크기', () => {
  it('넓은 화면은 아치 1줄, 중간은 2줄, 좁은 화면은 4줄이다', () => {
    expect(computeFanLayout(22, 1072).rowSizes).toEqual([22])
    expect(computeFanLayout(22, 900).rowSizes).toEqual([22])
    expect(computeFanLayout(22, 899).rowSizes).toEqual([11, 11])
    expect(computeFanLayout(22, 560).rowSizes).toEqual([11, 11])
    expect(computeFanLayout(22, 559).rowSizes).toEqual([6, 6, 5, 5])
    expect(computeFanLayout(22, 320).rowSizes).toEqual([6, 6, 5, 5])
  })

  it('모든 너비에서 22장이고 카드 크기가 범위 안이며 높이는 너비의 1.5배다', () => {
    for (const W of WIDTHS) {
      const l = computeFanLayout(22, W)
      expect(l.cards).toHaveLength(22)
      expect(l.cardWidth).toBeGreaterThanOrEqual(FAN_CARD_MIN_WIDTH)
      expect(l.cardWidth).toBeLessThanOrEqual(FAN_CARD_MAX_WIDTH)
      expect(l.cardHeight).toBeCloseTo(l.cardWidth * CARD_ASPECT, 6)
    }
  })

  it('카드가 이전 격자 배치(약 4.5%)보다 크다: 휴대폰 너비 55px 이상, 1000px 이상 화면 75px 이상', () => {
    expect(computeFanLayout(22, 320).cardWidth).toBeGreaterThanOrEqual(55)
    expect(computeFanLayout(22, 375).cardWidth).toBeGreaterThanOrEqual(60)
    expect(computeFanLayout(22, 1024).cardWidth).toBeGreaterThanOrEqual(70)
    expect(computeFanLayout(22, 1072).cardWidth).toBeGreaterThanOrEqual(80)
    expect(computeFanLayout(22, 1440).cardWidth).toBeGreaterThanOrEqual(95)
  })
})

describe('computeFanLayout: 영역 안에 들어간다', () => {
  it('회전한 카드까지 포함해 좌우는 여백 안, 위아래는 영역 안이다', () => {
    for (const W of WIDTHS) {
      const l = computeFanLayout(22, W)
      for (let i = 0; i < 22; i++) {
        const b = cardBounds(l, i)
        expect(b.minX, `W=${W} i=${i}`).toBeGreaterThanOrEqual(FAN_PAD_X - 1e-6)
        expect(b.maxX, `W=${W} i=${i}`).toBeLessThanOrEqual(W - FAN_PAD_X + 1e-6)
        expect(b.minY, `W=${W} i=${i}`).toBeGreaterThanOrEqual(0)
        expect(b.maxY, `W=${W} i=${i}`).toBeLessThanOrEqual(l.height)
      }
    }
  })

  it('가장 위 카드 위에 고른 카드가 튀어 오를 여백이 있다', () => {
    for (const W of WIDTHS) {
      const l = computeFanLayout(22, W)
      expect(Math.min(...l.cards.map((_, i) => cardBounds(l, i).minY))).toBeGreaterThanOrEqual(FAN_PAD_TOP - 1e-6)
    }
  })
})

describe('computeFanLayout: 아치 모양과 겹침', () => {
  it('1줄 아치: 각도가 -78도에서 +78도까지 고르게 늘고 좌우 대칭이다', () => {
    const l = computeFanLayout(22, 1072)
    const angles = l.cards.map((c) => c.angle)
    expect(angles[0]).toBeCloseTo(-FAN_CONFIGS[0].halfAngle, 6)
    expect(angles[21]).toBeCloseTo(FAN_CONFIGS[0].halfAngle, 6)
    for (let i = 1; i < 22; i++) expect(angles[i]).toBeGreaterThan(angles[i - 1])
    const step = angles[1] - angles[0]
    for (let i = 1; i < 22; i++) expect(angles[i] - angles[i - 1]).toBeCloseTo(step, 6)
    for (let i = 0; i < 11; i++) expect(angles[i]).toBeCloseTo(-angles[21 - i], 6)
  })

  it('1줄 아치: 가운데가 가장 높고 양 끝이 낮으며 좌우 대칭이다(반원 모양)', () => {
    const l = computeFanLayout(22, 1072)
    const ys = l.cards.map((_, i) => center(l, i).y)
    const xs = l.cards.map((_, i) => center(l, i).x)
    const top = Math.min(...ys)
    expect(ys[10]).toBeCloseTo(top, 0)
    expect(ys[11]).toBeCloseTo(top, 0)
    expect(ys[0]).toBeGreaterThan(top + l.cardHeight)
    expect(ys[21]).toBeCloseTo(ys[0], 6)
    for (let i = 0; i < 11; i++) {
      expect(xs[i] + xs[21 - i]).toBeCloseTo(1072, 6)
      expect(ys[i]).toBeCloseTo(ys[21 - i], 6)
    }
    // 원호: 반지름 = 카드 너비 x (1 - 겹침) / 각도 간격(라디안). 모든 카드 중심이 같은 원 위에 있다.
    const stepRad = ((l.cards[1].angle - l.cards[0].angle) * Math.PI) / 180
    const R = (l.cardWidth * (1 - FAN_CONFIGS[0].overlap)) / stepRad
    const cx = 1072 / 2
    const theta0 = (l.cards[0].angle * Math.PI) / 180
    for (let i = 0; i < 22; i++) {
      const theta = (l.cards[i].angle * Math.PI) / 180
      expect(xs[i] - cx).toBeCloseTo(R * Math.sin(theta), 5)
      expect(ys[i] - ys[0]).toBeCloseTo(R * (Math.cos(theta0) - Math.cos(theta)), 5)
    }
  })

  it('카드는 바깥쪽을 향해 기울어 있다(왼쪽 카드는 반시계, 오른쪽 카드는 시계 방향)', () => {
    const l = computeFanLayout(22, 1072)
    expect(l.cards[0].angle).toBeLessThan(0)
    expect(l.cards[21].angle).toBeGreaterThan(0)
    expect(Math.abs(l.cards[10].angle)).toBeLessThan(5)
  })

  it('이웃 카드와 카드 너비의 약 30%(좁은 화면 25%)만큼 겹친다: 완전히 가리지도, 떨어지지도 않는다', () => {
    for (const W of WIDTHS) {
      const l = computeFanLayout(22, W)
      const overlap = FAN_CONFIGS.find((c) => W >= c.minWidth)!.overlap
      for (let i = 1; i < 22; i++) {
        if (l.cards[i].row !== l.cards[i - 1].row) continue
        const a = center(l, i - 1)
        const b = center(l, i)
        // 이웃 사이의 현(직선) 거리는 원호 길이 w(1-overlap)보다 조금 짧다
        const d = Math.hypot(b.x - a.x, b.y - a.y)
        expect(d, `W=${W} i=${i}`).toBeLessThanOrEqual(l.cardWidth * (1 - overlap) + 1e-6)
        expect(d, `W=${W} i=${i}`).toBeGreaterThan(l.cardWidth * 0.55)
        expect(d, `W=${W} i=${i}`).toBeLessThan(l.cardWidth) // 겹친다
      }
    }
  })

  it('여러 줄이면 줄이 위에서 아래로 쌓이고 아래 줄이 위 줄을 일부 가린다', () => {
    for (const W of [320, 375, 700]) {
      const l = computeFanLayout(22, W)
      const rows = l.rowSizes.length
      expect(rows).toBeGreaterThan(1)
      const rowTop = (r: number) => Math.min(...l.cards.map((c, i) => (c.row === r ? cardBounds(l, i).minY : Infinity)))
      const rowBottom = (r: number) => Math.max(...l.cards.map((c, i) => (c.row === r ? cardBounds(l, i).maxY : -Infinity)))
      for (let r = 1; r < rows; r++) {
        expect(rowTop(r)).toBeGreaterThan(rowTop(r - 1))
        expect(rowTop(r)).toBeLessThan(rowBottom(r - 1)) // 세로로 일부 겹친다
      }
    }
  })

  it('줄마다 같은 곡률과 같은 각도 간격이다', () => {
    const l = computeFanLayout(22, 700)
    const r0 = l.cards.filter((c) => c.row === 0).map((c) => c.angle)
    const r1 = l.cards.filter((c) => c.row === 1).map((c) => c.angle)
    expect(r0).toHaveLength(11)
    expect(r1).toHaveLength(11)
    for (let j = 0; j < 11; j++) expect(r0[j]).toBeCloseTo(r1[j], 6)
  })
})

describe('computeFanLayout: 그 밖의 성질', () => {
  it('같은 입력이면 같은 결과다', () => {
    expect(computeFanLayout(22, 1000)).toEqual(computeFanLayout(22, 1000))
  })

  it('적은 장수와 한 장도 처리한다', () => {
    const one = computeFanLayout(1, 1000)
    expect(one.cards).toHaveLength(1)
    expect(one.cards[0].angle).toBeCloseTo(0, 6)
    const five = computeFanLayout(5, 1000)
    expect(five.cards).toHaveLength(5)
    expect(five.rowSizes).toEqual([5])
  })

  it('잘못된 입력은 거부한다', () => {
    expect(() => computeFanLayout(0, 1000)).toThrow()
    expect(() => computeFanLayout(22, 0)).toThrow()
    expect(() => computeFanLayout(22, -5)).toThrow()
    expect(() => computeFanLayout(22, NaN)).toThrow()
    expect(() => computeFanLayout(2.5, 1000)).toThrow()
  })
})
