/**
 * 카드를 아치(반원) 모양으로 펼치는 배치 계산 (순수 함수, 난수와 DOM을 쓰지 않는다).
 *
 * 카드는 한 원호 위에 놓이고, 카드의 윗면이 원의 바깥쪽을 향하도록 기울어 부채꼴로 펼쳐진다.
 * 이웃 카드와는 카드 너비의 `overlap` 비율만큼 겹친다. 화면이 좁으면 한 줄에 다 놓을 수 없으므로
 * 같은 곡률의 원호를 여러 줄로 쌓는다(넓은 화면 1줄, 중간 2줄, 좁은 화면 4줄).
 * 카드 크기는 "가장 긴 줄이 영역 너비 안에 들어가는 가장 큰 크기"로 정한다.
 */

export type FanCard = {
  /** 회전하지 않은 카드 상자의 왼쪽 위 모서리(영역 안 좌표, px). 회전은 카드 중심을 기준으로 한다 */
  x: number
  y: number
  /** 카드를 기울이는 각도(도). 0이면 똑바로, 양수면 시계 방향 */
  angle: number
  /** 몇 번째 줄인가(0부터) */
  row: number
}

export type FanLayout = {
  width: number
  height: number
  cardWidth: number
  cardHeight: number
  rowSizes: number[]
  cards: FanCard[]
}

type Config = { minWidth: number; rows: number; halfAngle: number; overlap: number }

/** 너비가 큰 설정부터 검사한다. 마지막은 모든 너비에 해당한다. */
export const FAN_CONFIGS: readonly Config[] = [
  { minWidth: 900, rows: 1, halfAngle: 78, overlap: 0.3 },
  { minWidth: 560, rows: 2, halfAngle: 58, overlap: 0.3 },
  { minWidth: 0, rows: 4, halfAngle: 34, overlap: 0.25 },
]

export const FAN_CARD_MIN_WIDTH = 40
export const FAN_CARD_MAX_WIDTH = 150
/** 카드 높이 / 너비. 카드 앞면 이미지(1200x2000)와 같은 비율이다 */
export const CARD_ASPECT = 5 / 3
/** 좌우 여백. 고른 카드가 위로 튀어나올 때 영역 밖으로 크게 나가지 않게 하는 여유다 */
export const FAN_PAD_X = 14
/** 위쪽 여백. 고른 카드가 튀어 오르는 높이(약 2rem)보다 커야 한다 */
export const FAN_PAD_TOP = 44
export const FAN_PAD_BOTTOM = 24
/** 줄이 여러 개일 때 아래 줄이 위 줄을 가리는 정도(카드 높이의 비율) */
const ROW_OVERLAP = 0.4

const rad = (deg: number) => (deg * Math.PI) / 180

/** `count`장을 `rows`줄에 고르게 나눈다(앞 줄이 같거나 한 장 많다). */
export function distribute(count: number, rows: number): number[] {
  if (!Number.isInteger(count) || count < 1) throw new Error('invalid count')
  if (!Number.isInteger(rows) || rows < 1) throw new Error('invalid rows')
  const used = Math.min(rows, count)
  const base = Math.floor(count / used)
  const extra = count % used
  return Array.from({ length: used }, (_, i) => base + (i < extra ? 1 : 0))
}

/** 회전한 카드의 네 모서리를 포함하는 범위 */
function boundsOf(cx: number, cy: number, w: number, h: number, angleRad: number) {
  const cos = Math.cos(angleRad)
  const sin = Math.sin(angleRad)
  const halfX = (Math.abs(cos) * w + Math.abs(sin) * h) / 2
  const halfY = (Math.abs(sin) * w + Math.abs(cos) * h) / 2
  return { minX: cx - halfX, maxX: cx + halfX, minY: cy - halfY, maxY: cy + halfY }
}

export function computeFanLayout(count: number, width: number): FanLayout {
  if (!Number.isInteger(count) || count < 1) throw new Error('invalid count')
  if (!Number.isFinite(width) || width <= 0) throw new Error('invalid width')

  const cfg = FAN_CONFIGS.find((c) => width >= c.minWidth) ?? FAN_CONFIGS[FAN_CONFIGS.length - 1]
  const rowSizes = distribute(count, cfg.rows)
  const nMax = Math.max(...rowSizes)
  const A = rad(cfg.halfAngle)
  // 이웃 카드 사이의 각도 간격. 가장 긴 줄이 -A..+A를 채운다.
  const step = nMax > 1 ? (2 * A) / (nMax - 1) : 0

  // 가장 긴 줄의 가장 바깥 카드가 영역 안에 들어가는 최대 너비:
  //   R sin(A) + (w/2)cos(A) + (h/2)sin(A) <= width/2 - pad,  R = w (1 - overlap) / step
  const edge = (nMax - 1) / 2 * step
  const reach = step > 0 ? ((1 - cfg.overlap) / step) * Math.sin(edge) : 0
  const k = reach + 0.5 * Math.cos(edge) + (CARD_ASPECT / 2) * Math.sin(edge)
  const fit = (width / 2 - FAN_PAD_X) / k
  const w = Math.max(FAN_CARD_MIN_WIDTH, Math.min(FAN_CARD_MAX_WIDTH, fit))
  const h = w * CARD_ASPECT
  const radius = step > 0 ? (w * (1 - cfg.overlap)) / step : 0

  // 줄마다 원호 위의 카드 중심과 회전한 카드의 범위를 구한다(줄의 원 중심을 원점, 위쪽을 -y로 둔다).
  const rows = rowSizes.map((n) => {
    const items = Array.from({ length: n }, (_, j) => {
      const theta = (j - (n - 1) / 2) * step
      const cx = radius * Math.sin(theta)
      const cy = -radius * Math.cos(theta)
      return { cx, cy, theta, ...boundsOf(cx, cy, w, h, theta) }
    })
    const minY = Math.min(...items.map((i) => i.minY))
    const maxY = Math.max(...items.map((i) => i.maxY))
    return { items, minY, height: maxY - minY }
  })

  const cards: FanCard[] = []
  let top = FAN_PAD_TOP
  rows.forEach((row, r) => {
    // 줄의 맨 위가 `top`에 오도록 세로로 옮긴다.
    const shiftY = top - row.minY
    for (const item of row.items) {
      cards.push({
        x: width / 2 + item.cx - w / 2,
        y: item.cy + shiftY - h / 2,
        angle: (item.theta * 180) / Math.PI,
        row: r,
      })
    }
    top += row.height - (r < rows.length - 1 ? ROW_OVERLAP * h : 0)
  })
  const height = top + FAN_PAD_BOTTOM

  return { width, height, cardWidth: w, cardHeight: h, rowSizes, cards }
}

/** 회전한 카드의 영역 안 범위(테스트와 점검용) */
export function cardBounds(layout: FanLayout, index: number) {
  const c = layout.cards[index]
  return boundsOf(c.x + layout.cardWidth / 2, c.y + layout.cardHeight / 2, layout.cardWidth, layout.cardHeight, rad(c.angle))
}
