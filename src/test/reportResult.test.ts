import { describe, expect, it } from 'vitest'
import { parseReportResult } from '../api/reportResult'

type Goal = { title: string; reason: string; tasks: string[] }
type Fixture = {
  analysis: { summary: string; achievements: string[]; lessons: string[] }
  goals: Goal[]
}

function makeValid(): Fixture {
  return {
    analysis: { summary: '요약', achievements: ['가', '나'], lessons: ['다', '라'] },
    goals: [1, 2, 3].map((n) => ({ title: `목표${n}`, reason: '이유', tasks: ['할 일 1', '할 일 2'] })),
  }
}

/** 기준 fixture를 복제해 변형한 뒤 파싱한다. */
function parseWith(mutate: (draft: Fixture & Record<string, unknown>) => void) {
  const draft = makeValid() as Fixture & Record<string, unknown>
  mutate(draft)
  return parseReportResult(draft)
}

describe('parseReportResult: 정상 입력', () => {
  it('정상적인 결과를 같은 내용으로 돌려준다', () => {
    expect(parseReportResult(makeValid())).toEqual(makeValid())
  })

  it('입력 객체와 배열을 그대로 돌려주지 않고 복사한다', () => {
    const input = makeValid()
    const output = parseReportResult(input)
    expect(output).not.toBeNull()
    expect(output).not.toBe(input)
    expect(output?.analysis.achievements).not.toBe(input.analysis.achievements)
    expect(output?.goals[0].tasks).not.toBe(input.goals[0].tasks)
  })
})

describe('parseReportResult: 필수 필드 누락', () => {
  it('최상위 analysis 누락', () => {
    expect(parseWith((d) => delete (d as Record<string, unknown>).analysis)).toBeNull()
  })

  it('최상위 goals 누락', () => {
    expect(parseWith((d) => delete (d as Record<string, unknown>).goals)).toBeNull()
  })

  it.each(['summary', 'achievements', 'lessons'] as const)('analysis.%s 누락', (key) => {
    expect(parseWith((d) => delete (d.analysis as Record<string, unknown>)[key])).toBeNull()
  })

  it.each(['title', 'reason', 'tasks'] as const)('goal.%s 누락', (key) => {
    expect(parseWith((d) => delete (d.goals[1] as Record<string, unknown>)[key])).toBeNull()
  })
})

describe('parseReportResult: 잘못된 타입', () => {
  it.each([[123], [null], [undefined], [['a']], [{}]])('summary가 문자열이 아니면 거부한다 (%j)', (value) => {
    expect(parseWith((d) => ((d.analysis as Record<string, unknown>).summary = value))).toBeNull()
  })

  it('analysis가 객체가 아니면 거부한다', () => {
    expect(parseWith((d) => ((d as Record<string, unknown>).analysis = 'x'))).toBeNull()
    expect(parseWith((d) => ((d as Record<string, unknown>).analysis = null))).toBeNull()
    expect(parseWith((d) => ((d as Record<string, unknown>).analysis = []))).toBeNull()
  })

  it('goals가 배열이 아니면 거부한다', () => {
    expect(parseWith((d) => ((d as Record<string, unknown>).goals = {}))).toBeNull()
    expect(parseWith((d) => ((d as Record<string, unknown>).goals = 'x'))).toBeNull()
    expect(parseWith((d) => ((d as Record<string, unknown>).goals = null))).toBeNull()
  })

  it('goal 항목이 객체가 아니면 거부한다', () => {
    expect(parseWith((d) => ((d.goals as unknown[])[0] = 'x'))).toBeNull()
    expect(parseWith((d) => ((d.goals as unknown[])[0] = null))).toBeNull()
    expect(parseWith((d) => ((d.goals as unknown[])[0] = []))).toBeNull()
  })

  it('goal.title과 goal.reason이 문자열이 아니면 거부한다', () => {
    expect(parseWith((d) => ((d.goals[0] as Record<string, unknown>).title = 1))).toBeNull()
    expect(parseWith((d) => ((d.goals[0] as Record<string, unknown>).reason = null))).toBeNull()
  })

  it('목록 항목이 문자열이 아니면 거부한다', () => {
    expect(parseWith((d) => ((d.analysis.achievements as unknown[])[0] = 1))).toBeNull()
    expect(parseWith((d) => ((d.analysis.lessons as unknown[])[1] = null))).toBeNull()
    expect(parseWith((d) => ((d.goals[2].tasks as unknown[])[0] = {}))).toBeNull()
  })

  it('목록이 배열이 아니면 거부한다', () => {
    expect(parseWith((d) => ((d.analysis as Record<string, unknown>).achievements = '가,나'))).toBeNull()
    expect(parseWith((d) => ((d.goals[0] as Record<string, unknown>).tasks = 'a'))).toBeNull()
  })
})

describe('parseReportResult: 배열 개수', () => {
  it.each([0, 1, 3])('achievements가 %i개면 거부한다', (count) => {
    expect(parseWith((d) => (d.analysis.achievements = Array.from({ length: count }, () => '가')))).toBeNull()
  })

  it.each([0, 1, 3])('lessons가 %i개면 거부한다', (count) => {
    expect(parseWith((d) => (d.analysis.lessons = Array.from({ length: count }, () => '가')))).toBeNull()
  })

  it.each([0, 1, 2, 4])('goals가 %i개면 거부한다', (count) => {
    expect(parseWith((d) => (d.goals = Array.from({ length: count }, () => makeValid().goals[0])))).toBeNull()
  })

  it.each([0, 1, 3])('goal.tasks가 %i개면 거부한다', (count) => {
    expect(parseWith((d) => (d.goals[1].tasks = Array.from({ length: count }, () => '할 일')))).toBeNull()
  })

  it('목록이 정확한 개수이면 허용한다', () => {
    expect(parseWith(() => {})).not.toBeNull()
  })
})

describe('parseReportResult: 추가 필드', () => {
  it('최상위 추가 필드를 거부한다', () => {
    expect(parseWith((d) => (d.extra = 'x'))).toBeNull()
  })

  it('analysis 내부 추가 필드를 거부한다', () => {
    expect(parseWith((d) => ((d.analysis as Record<string, unknown>).extra = 'x'))).toBeNull()
  })

  it('goal 내부 추가 필드를 거부한다', () => {
    expect(parseWith((d) => ((d.goals[2] as Record<string, unknown>).extra = 'x'))).toBeNull()
  })

  it('추가 필드의 값이 undefined여도 거부한다', () => {
    expect(parseWith((d) => (d.extra = undefined))).toBeNull()
  })
})

describe('parseReportResult: 길이 경계 (코드 포인트 기준)', () => {
  const cases: Array<{ name: string; max: number; set: (d: Fixture, value: string) => void }> = [
    { name: 'summary', max: 200, set: (d, v) => (d.analysis.summary = v) },
    { name: 'achievement', max: 60, set: (d, v) => (d.analysis.achievements[1] = v) },
    { name: 'lesson', max: 60, set: (d, v) => (d.analysis.lessons[0] = v) },
    { name: 'goal.title', max: 30, set: (d, v) => (d.goals[0].title = v) },
    { name: 'goal.reason', max: 100, set: (d, v) => (d.goals[1].reason = v) },
    { name: 'goal.task', max: 60, set: (d, v) => (d.goals[2].tasks[1] = v) },
  ]

  describe.each(cases)('$name (최대 $max자)', ({ max, set }) => {
    it('최대 길이는 허용한다', () => {
      expect(parseWith((d) => set(d, '가'.repeat(max)))).not.toBeNull()
    })

    it('최대 길이보다 1자 길면 거부한다', () => {
      expect(parseWith((d) => set(d, '가'.repeat(max + 1)))).toBeNull()
    })

    it('1자는 허용한다', () => {
      expect(parseWith((d) => set(d, '가'))).not.toBeNull()
    })

    it('빈 문자열은 거부한다', () => {
      expect(parseWith((d) => set(d, ''))).toBeNull()
    })

    it('이모지(UTF-16 두 단위)로 최대 코드 포인트 수를 채우면 허용한다', () => {
      const value = '😀'.repeat(max)
      expect(value.length).toBe(max * 2)
      expect(parseWith((d) => set(d, value))).not.toBeNull()
    })

    it('이모지로 최대 코드 포인트 수를 1개 넘으면 거부한다', () => {
      expect(parseWith((d) => set(d, '😀'.repeat(max + 1)))).toBeNull()
    })
  })

  it('UTF-16 길이로는 초과지만 코드 포인트로는 경계 안이면 허용한다', () => {
    const value = '😀'.repeat(30)
    expect(value.length).toBeGreaterThan(30)
    expect(parseWith((d) => (d.goals[0].title = value))?.goals[0].title).toBe(value)
  })

  it('결합 문자는 각각 한 코드 포인트로 센다', () => {
    const combining = 'e\u0301'
    expect(Array.from(combining)).toHaveLength(2)
    expect(parseWith((d) => (d.goals[0].title = combining.repeat(15)))).not.toBeNull()
    expect(parseWith((d) => (d.goals[0].title = combining.repeat(15) + 'a'))).toBeNull()
  })
})

describe('parseReportResult: 잘못된 입력', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['빈 배열', []],
    ['정상 결과를 담은 배열', [makeValid()]],
    ['문자열', 'text'],
    ['JSON 문자열', JSON.stringify(makeValid())],
    ['숫자', 42],
    ['불리언', true],
    ['빈 객체', {}],
  ])('%s는 거부한다', (_name, input) => {
    expect(parseReportResult(input)).toBeNull()
  })
})

describe('parseReportResult: 공백 문자열 정책', () => {
  it('공백만 있는 문자열도 길이 제한을 충족하면 허용한다', () => {
    const result = parseWith((d) => {
      d.analysis.summary = '   '
      d.analysis.achievements[0] = ' '
      d.goals[0].title = '\t\n'
    })
    expect(result).not.toBeNull()
    expect(result?.analysis.summary).toBe('   ')
    expect(result?.goals[0].title).toBe('\t\n')
  })

  it('공백만 있어도 최대 길이를 넘으면 거부한다', () => {
    expect(parseWith((d) => (d.goals[0].title = ' '.repeat(31)))).toBeNull()
  })

  it('앞뒤 공백을 다듬지 않고 그대로 보존한다', () => {
    expect(parseWith((d) => (d.analysis.summary = '  요약  '))?.analysis.summary).toBe('  요약  ')
  })
})
