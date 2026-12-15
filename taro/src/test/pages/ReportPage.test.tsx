import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REPORT_LIMITS } from '../../../backend/shared/reportLimits'
import { describeViolation } from '../../lib/reportMessages'
import { renderAt } from './helpers'

const RESULT = {
  analysis: {
    summary: '올해 꾸준히 노력한 점이 돋보입니다.',
    achievements: ['공모전 입상', '꾸준한 학습'],
    lessons: ['계획을 작게 나누기', '쉬는 시간 지키기'],
  },
  goals: [
    { title: '자격증 취득', reason: '진로에 도움이 됩니다.', tasks: ['매일 30분 공부', '모의고사 풀기'] },
    { title: '운동 습관', reason: '체력이 기반입니다.', tasks: ['주 3회 걷기', '스트레칭 하기'] },
    { title: '독서 확대', reason: '시야를 넓힙니다.', tasks: ['월 2권 읽기', '독후감 쓰기'] },
  ],
}

function mockFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  const spy = vi.fn(async () => new Response(JSON.stringify(body), { status, headers }))
  vi.stubGlobal('fetch', spy)
  return spy
}
async function fill(user: ReturnType<typeof userEvent.setup>, a = '공모전 입상', r = '운동 부족', g = '자격증 취득') {
  // 긴 글은 type보다 change 이벤트가 빠르다.
  fireEvent.change(screen.getByLabelText('올해의 성과'), { target: { value: a } })
  fireEvent.change(screen.getByLabelText('올해의 아쉬움'), { target: { value: r } })
  fireEvent.change(screen.getByLabelText('새해 목표'), { target: { value: g } })
  await user.click(screen.getByRole('button', { name: '리포트 받기' }))
}

beforeEach(() => vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.test'))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('ReportPage', () => {
  it('세 입력칸과 글자 수를 보여 주고 저장하지 않는다는 안내가 있다', () => {
    renderAt('/report')
    expect(screen.getByRole('heading', { level: 1, name: 'AI 신년 리포트' })).toBeInTheDocument()
    for (const label of ['올해의 성과', '올해의 아쉬움', '새해 목표']) expect(screen.getByLabelText(label)).toBeInTheDocument()
    expect(screen.getByText('전체 0 / 1500자')).toBeInTheDocument()
    expect(screen.getByText(/서비스에 저장하지 않습니다/)).toBeInTheDocument()
  })

  it('입력하면 글자 수가 갱신되고 한도를 넘으면 초과로 표시한다', () => {
    renderAt('/report')
    fireEvent.change(screen.getByLabelText('올해의 성과'), { target: { value: '가'.repeat(REPORT_LIMITS.fieldMax + 1) } })
    expect(screen.getByText(`${REPORT_LIMITS.fieldMax + 1} / ${REPORT_LIMITS.fieldMax}자 (초과)`)).toBeInTheDocument()
  })

  it('제출하면 공개 POST /report를 부르고 결과를 보여 준다(Authorization 헤더 없음)', async () => {
    const spy = mockFetch(200, RESULT)
    renderAt('/report')
    const user = userEvent.setup()
    await fill(user)
    expect(await screen.findByRole('heading', { level: 2, name: '나의 신년 리포트' })).toHaveFocus()
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.example.test/report')
    expect(init.method).toBe('POST')
    expect(new Headers(init.headers).has('Authorization')).toBe(false)
    expect(JSON.parse(init.body as string)).toEqual({ achievements: '공모전 입상', regrets: '운동 부족', goals: '자격증 취득' })
    const result = within(screen.getByRole('region', { name: '나의 신년 리포트' }))
    expect(result.getByText(RESULT.analysis.summary)).toBeInTheDocument()
    for (const g of RESULT.goals) {
      expect(result.getByText(new RegExp(g.title))).toBeInTheDocument()
      for (const t of g.tasks) expect(result.getByText(t)).toBeInTheDocument()
    }
    expect(screen.getByRole('complementary', { name: '이용 안내' })).toBeInTheDocument()
  })

  it('비어 있으면 요청하지 않고 어떤 칸이 비었는지 알려 준다', async () => {
    const spy = mockFetch(200, RESULT)
    renderAt('/report')
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '리포트 받기' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent("'올해의 성과'을(를) 입력해 주세요.")
    expect(spy).not.toHaveBeenCalled()
  })

  it('한 칸이 한도를 넘으면 요청하지 않고 안내한다', async () => {
    const spy = mockFetch(200, RESULT)
    renderAt('/report')
    const user = userEvent.setup()
    await fill(user, '가'.repeat(REPORT_LIMITS.fieldMax + 1))
    expect(await screen.findByRole('alert')).toHaveTextContent(`'올해의 성과'은(는) ${REPORT_LIMITS.fieldMax}자 이하로 입력해 주세요.`)
    expect(spy).not.toHaveBeenCalled()
  })

  it('합계가 한도를 넘으면 합계 안내를 보여 준다', async () => {
    mockFetch(200, RESULT)
    renderAt('/report')
    const user = userEvent.setup()
    const long = '가'.repeat(REPORT_LIMITS.fieldMax)
    await fill(user, long, long, long)
    expect(await screen.findByRole('alert')).toHaveTextContent(`합계는 ${REPORT_LIMITS.totalMax}자 이하`)
  })

  it('429는 대기 시간을, 서버 오류는 일반 안내를, 통신 실패는 연결 안내를 보여 준다', async () => {
    renderAt('/report')
    const user = userEvent.setup()
    mockFetch(429, {}, { 'Retry-After': '12' })
    await fill(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('12초쯤 뒤에 다시 시도')

    mockFetch(503, { error: { code: 'MODEL_UNAVAILABLE', message: 'SECRET-SERVER-TEXT' } })
    await user.click(screen.getByRole('button', { name: '리포트 받기' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('지금은 리포트를 만들 수 없습니다'))
    expect(document.body).not.toHaveTextContent('SECRET')

    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('x') }))
    await user.click(screen.getByRole('button', { name: '리포트 받기' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('연결에 문제가 있습니다'))
  })

  it('모양이 틀린 성공 응답은 결과로 보여 주지 않는다', async () => {
    mockFetch(200, { analysis: {}, goals: [] })
    renderAt('/report')
    const user = userEvent.setup()
    await fill(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('지금은 리포트를 만들 수 없습니다')
    expect(screen.queryByRole('heading', { name: '나의 신년 리포트' })).not.toBeInTheDocument()
  })

  it('진행 중에는 버튼이 비활성이다', async () => {
    let release: (r: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => (release = r))))
    renderAt('/report')
    const user = userEvent.setup()
    await fill(user)
    expect(screen.getByRole('button', { name: '분석하는 중입니다' })).toBeDisabled()
    expect(screen.getByText(/AI가 내용을 읽고 있습니다/)).toBeInTheDocument()
    release(new Response(JSON.stringify(RESULT), { status: 200 }))
    await screen.findByRole('heading', { name: '나의 신년 리포트' })
  })

  it('입력과 결과를 브라우저 저장소에 쓰지 않는다', async () => {
    const set = vi.spyOn(Storage.prototype, 'setItem')
    mockFetch(200, RESULT)
    renderAt('/report')
    const user = userEvent.setup()
    await fill(user)
    await screen.findByRole('heading', { name: '나의 신년 리포트' })
    expect(set).not.toHaveBeenCalled()
    set.mockRestore()
  })

  it('결과 닫기를 누르면 결과가 사라진다', async () => {
    mockFetch(200, RESULT)
    renderAt('/report')
    const user = userEvent.setup()
    await fill(user)
    await user.click(await screen.findByRole('button', { name: '결과 닫기' }))
    expect(screen.queryByRole('heading', { name: '나의 신년 리포트' })).not.toBeInTheDocument()
  })
})

describe('describeViolation', () => {
  it('알려진 규칙은 한국어 문장으로, 나머지는 일반 문장으로 바꾼다', () => {
    expect(describeViolation({ field: 'regrets', rule: 'required' })).toBe("'올해의 아쉬움'을(를) 입력해 주세요.")
    expect(describeViolation({ field: 'goals', rule: 'too_long' })).toContain('600자')
    expect(describeViolation({ field: '_total', rule: 'total_too_long' })).toContain('1500자')
    expect(describeViolation({ field: '_body', rule: 'unknown_field' })).toBe('입력한 내용을 다시 확인해 주세요.')
  })
})
