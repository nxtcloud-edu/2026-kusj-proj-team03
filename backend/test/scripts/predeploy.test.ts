import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import {
  branchGuard,
  checkAlertEmail,
  checkAllowedOrigins,
  checkModelIdEnv,
  checkRegionEnv,
  createAwsCliAccountPort,
  decideReservedConcurrency,
  evaluateInvocationLogging,
  originProblem,
  runAccountChecks,
  runLocalChecks,
} from '../../scripts/predeploy'
import type { AccountPort, LocalDeps } from '../../scripts/predeploy'

const SECRET = 'SECRET-VALUE-4417'

describe('branchGuard', () => {
  it('feature/taro만 통과한다', () => {
    expect(branchGuard('feature/taro')).toBeNull()
    expect(branchGuard(' feature/taro\n')).toBeNull()
  })

  it.each(['main', 'master', 'feature/other', 'feature/taro2', 'Feature/taro', 'develop', 'HEAD'])(
    '%s 브랜치는 거부한다',
    (branch) => {
      expect(branchGuard(branch)?.code).toBe('BRANCH_NOT_ALLOWED')
    },
  )

  it.each([null, undefined, '', '   '])('브랜치를 알 수 없으면(%j) 거부한다', (branch) => {
    expect(branchGuard(branch)?.code).toBe('BRANCH_UNKNOWN')
  })
})

describe('checkRegionEnv', () => {
  it('설정이 없거나 us-east-1이면 통과한다', () => {
    expect(checkRegionEnv({})).toEqual([])
    expect(checkRegionEnv({ AWS_REGION: '', AWS_DEFAULT_REGION: '' })).toEqual([])
    expect(checkRegionEnv({ AWS_REGION: 'us-east-1', AWS_DEFAULT_REGION: 'us-east-1' })).toEqual([])
  })

  it('다른 리전이 설정되어 있으면 변수 이름별로 거부하고 값은 출력하지 않는다', () => {
    const failures = checkRegionEnv({ AWS_REGION: 'ap-northeast-2', AWS_DEFAULT_REGION: 'us-west-2' })
    expect(failures.map((f) => f.code)).toEqual(['REGION_NOT_ALLOWED', 'REGION_NOT_ALLOWED'])
    expect(failures[0].message).toContain('AWS_REGION')
    expect(failures[1].message).toContain('AWS_DEFAULT_REGION')
    expect(JSON.stringify(failures)).not.toMatch(/ap-northeast-2|us-west-2/)
  })

  it('둘 중 하나만 틀려도 거부한다', () => {
    expect(checkRegionEnv({ AWS_REGION: 'us-east-1', AWS_DEFAULT_REGION: 'eu-west-1' })).toHaveLength(1)
    expect(checkRegionEnv({ AWS_REGION: 'us-east-2' })).toHaveLength(1)
  })
})

describe('허용 출처 검사', () => {
  it.each([
    'http://localhost:5173',
    'http://localhost:3000',
    'http://localhost:65535',
    'https://feature-taro.d1abc23.amplifyapp.com',
    'https://example.com',
    'https://example.com:8443',
  ])('%s는 허용한다', (origin) => {
    expect(originProblem(origin)).toBeNull()
  })

  it.each([
    ['*', 'ORIGIN_WILDCARD'],
    ['https://*.example.com', 'ORIGIN_WILDCARD'],
    ['http://localhost:*', 'ORIGIN_WILDCARD'],
    ['http://localhost', 'ORIGIN_INVALID'],
    ['http://localhost:0', 'ORIGIN_INVALID'],
    ['http://localhost:70000', 'ORIGIN_INVALID'],
    ['http://localhost:5173/', 'ORIGIN_INVALID'],
    ['http://127.0.0.1:5173', 'ORIGIN_INVALID'],
    ['http://example.com', 'ORIGIN_INVALID'],
    ['https://example.com/', 'ORIGIN_INVALID'],
    ['https://example.com/path', 'ORIGIN_INVALID'],
    ['https://example.com?x=1', 'ORIGIN_INVALID'],
    ['https://example.com#frag', 'ORIGIN_INVALID'],
    ['https://user:pw@example.com', 'ORIGIN_INVALID'],
    ['https://exa mple.com', 'ORIGIN_INVALID'],
    ['https://', 'ORIGIN_INVALID'],
    ['https://EXAMPLE.com', 'ORIGIN_INVALID'],
    ['ftp://example.com', 'ORIGIN_INVALID'],
    ['example.com', 'ORIGIN_INVALID'],
  ])('%s는 %s로 거부한다', (origin, code) => {
    expect(originProblem(origin)).toBe(code)
  })

  it('환경 변수가 없으면 오류 없이 템플릿 기본값을 쓴다', () => {
    expect(checkAllowedOrigins(undefined)).toEqual({ origins: [], failures: [] })
  })

  it('쉼표 목록을 항목별로 검사하고 값 대신 항목 번호만 출력한다', () => {
    const result = checkAllowedOrigins(`http://localhost:5173, https://ok.example.com,*,https://bad.example.com/,,${SECRET}`)
    expect(result.origins).toEqual(['http://localhost:5173', 'https://ok.example.com'])
    expect(result.failures.map((f) => f.code)).toEqual([
      'ORIGIN_WILDCARD',
      'ORIGIN_INVALID',
      'ORIGIN_EMPTY',
      'ORIGIN_INVALID',
    ])
    expect(JSON.stringify(result.failures)).not.toContain(SECRET)
    expect(JSON.stringify(result.failures)).not.toContain('bad.example.com')
  })

  it('빈 문자열은 거부한다', () => {
    expect(checkAllowedOrigins('').failures.map((f) => f.code)).toEqual(['ORIGIN_EMPTY'])
  })

  it('목록 어디에든 와일드카드가 있으면 항상 실패하고 허용 목록에 남지 않는다', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom<string>('http://localhost:5173', 'https://a.example.com'), { maxLength: 3 }), fc.nat({ max: 3 }), (items, at) => {
        const list: string[] = [...items]
        list.splice(Math.min(at, list.length), 0, '*')
        const result = checkAllowedOrigins(list.join(','))
        expect(result.failures.some((f) => f.code === 'ORIGIN_WILDCARD')).toBe(true)
        expect(result.origins).not.toContain('*')
      }),
      { numRuns: 100 },
    )
  })
})

describe('이메일과 모델 ID 환경 변수', () => {
  it('경보 이메일은 필수이고 형식을 검사하며 값을 출력하지 않는다', () => {
    expect(checkAlertEmail(undefined)?.code).toBe('ALERT_EMAIL_MISSING')
    expect(checkAlertEmail('  ')?.code).toBe('ALERT_EMAIL_MISSING')
    for (const bad of [`${SECRET}`, 'a@b', 'a b@c.com', '@c.com', 'a@@c.com']) {
      const failure = checkAlertEmail(bad)
      expect(failure?.code, bad).toBe('ALERT_EMAIL_INVALID')
      expect(JSON.stringify(failure)).not.toContain(bad)
    }
    expect(checkAlertEmail('team@example.com')).toBeNull()
  })

  it('ARCANA_MODEL_ID가 없으면 통과하고, 있으면 isFoundationModelId로 판정한다', () => {
    expect(checkModelIdEnv(undefined)).toBeNull()
    expect(checkModelIdEnv('amazon.nova-lite-v1:0')).toBeNull()
    for (const bad of [
      '',
      'us.amazon.nova-lite-v1:0',
      'global.anthropic.claude-sonnet-4-v1:0',
      'arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0',
      'a/b.c',
      `${SECRET}`,
    ]) {
      const failure = checkModelIdEnv(bad)
      expect(failure?.code, bad).toBe('MODEL_ID_INVALID')
      expect(JSON.stringify(failure)).not.toContain(SECRET)
    }
  })
})

describe('evaluateInvocationLogging', () => {
  it('설정이 없는 응답은 꺼짐이다', () => {
    expect(evaluateInvocationLogging({})).toBe('off')
    expect(evaluateInvocationLogging({ loggingConfig: null })).toBe('off')
    expect(evaluateInvocationLogging({ loggingConfig: {} })).toBe('off')
    expect(
      evaluateInvocationLogging({ loggingConfig: { textDataDeliveryEnabled: false, imageDataDeliveryEnabled: false } }),
    ).toBe('off')
  })

  it('모든 플래그가 false이고 전달 대상이 없으면 꺼짐이다', () => {
    expect(
      evaluateInvocationLogging({
        loggingConfig: {
          textDataDeliveryEnabled: false,
          imageDataDeliveryEnabled: false,
          embeddingDataDeliveryEnabled: false,
          videoDataDeliveryEnabled: false,
          audioDataDeliveryEnabled: false,
        },
      }),
    ).toBe('off')
  })

  it('cloudWatchConfig가 있으면 켜짐이다', () => {
    expect(evaluateInvocationLogging({ loggingConfig: { cloudWatchConfig: { logGroupName: 'x' } } })).toBe('on')
    expect(evaluateInvocationLogging({ loggingConfig: { cloudWatchConfig: {} } })).toBe('on')
  })

  it('cloudWatchConfig.largeDataDeliveryS3Config가 있으면 켜짐이다', () => {
    expect(
      evaluateInvocationLogging({
        loggingConfig: { cloudWatchConfig: { largeDataDeliveryS3Config: { bucketName: 'large-data' } } },
      }),
    ).toBe('on')
    expect(
      evaluateInvocationLogging({
        loggingConfig: {
          cloudWatchConfig: { logGroupName: 'g', roleArn: 'r', largeDataDeliveryS3Config: { bucketName: 'b', keyPrefix: 'p' } },
          textDataDeliveryEnabled: false,
        },
      }),
    ).toBe('on')
  })

  it('s3Config가 있으면 켜짐이다', () => {
    expect(evaluateInvocationLogging({ loggingConfig: { s3Config: { bucketName: 'x' } } })).toBe('on')
  })

  it.each([
    'textDataDeliveryEnabled',
    'imageDataDeliveryEnabled',
    'embeddingDataDeliveryEnabled',
    'videoDataDeliveryEnabled',
    'audioDataDeliveryEnabled',
  ])('%s가 true이면 켜짐이다', (flag) => {
    expect(evaluateInvocationLogging({ loggingConfig: { [flag]: true } })).toBe('on')
    // 다른 플래그가 false여도 하나만 true이면 켜짐이다.
    expect(evaluateInvocationLogging({ loggingConfig: { textDataDeliveryEnabled: false, [flag]: true } })).toBe('on')
  })

  it('전달 대상이 있으면 플래그 값이 이상해도 켜짐이다', () => {
    expect(evaluateInvocationLogging({ loggingConfig: { s3Config: 'x', textDataDeliveryEnabled: 'maybe' } })).toBe('on')
    expect(evaluateInvocationLogging({ loggingConfig: { cloudWatchConfig: 'x' } })).toBe('on')
  })

  it('응답 모양을 알 수 없으면 꺼짐으로 단정하지 않는다', () => {
    const odd: unknown[] = [
      null,
      undefined,
      'text',
      5,
      true,
      [],
      { loggingConfig: 'x' },
      { loggingConfig: 5 },
      { loggingConfig: [] },
      // 플래그 값이 불리언이 아님
      { loggingConfig: { textDataDeliveryEnabled: 'false' } },
      { loggingConfig: { audioDataDeliveryEnabled: 0 } },
      { loggingConfig: { videoDataDeliveryEnabled: null } },
      // 알려진 키가 하나도 없는 낯선 구조
      { loggingConfig: { somethingNew: true } },
      { loggingConfig: { newDestination: { x: 1 } } },
    ]
    for (const value of odd) {
      expect(evaluateInvocationLogging(value), JSON.stringify(value)).toBe('unknown')
    }
  })

  it('임의 조합에서 전달 대상이나 true 플래그가 있으면 항상 켜짐이다', () => {
    const flag = fc.constantFrom(
      'textDataDeliveryEnabled',
      'imageDataDeliveryEnabled',
      'embeddingDataDeliveryEnabled',
      'videoDataDeliveryEnabled',
      'audioDataDeliveryEnabled',
    )
    fc.assert(
      fc.property(
        fc.dictionary(flag, fc.boolean()),
        fc.constantFrom('cloudWatchConfig', 's3Config', 'largeData', 'flag'),
        (flags, kind) => {
          const config: Record<string, unknown> = { ...flags }
          if (kind === 'cloudWatchConfig') config.cloudWatchConfig = { logGroupName: 'g' }
          else if (kind === 's3Config') config.s3Config = { bucketName: 'b' }
          else if (kind === 'largeData') config.cloudWatchConfig = { largeDataDeliveryS3Config: { bucketName: 'b' } }
          else config.audioDataDeliveryEnabled = true
          expect(evaluateInvocationLogging({ loggingConfig: config })).toBe('on')
        },
      ),
      { numRuns: 200 },
    )
  })
})

describe('decideReservedConcurrency', () => {
  const settings = (unreserved: number) => ({ ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: unreserved })

  it('요청이 없으면 설정하지 않고 안내만 남긴다', () => {
    for (const requested of [undefined, '', '  ']) {
      const result = decideReservedConcurrency(requested, settings(1000))
      expect(result.parameter).toBe('')
      expect(result.failures).toEqual([])
      expect(result.notices).toHaveLength(1)
    }
  })

  it('한도가 충분하면 요청한 값을 그대로 쓴다', () => {
    expect(decideReservedConcurrency('5', settings(1000))).toEqual({ parameter: '5', notices: [], failures: [] })
    // 미예약 동시성 - 100까지 허용한다.
    expect(decideReservedConcurrency('900', settings(1000)).parameter).toBe('900')
    expect(decideReservedConcurrency('901', settings(1000)).parameter).toBe('')
  })

  it('신규 계정 한도(10)에서는 1 이상을 적용하지 않고 파라미터를 비우며 안내한다', () => {
    const result = decideReservedConcurrency('5', settings(10))
    expect(result.parameter).toBe('')
    expect(result.failures).toEqual([])
    expect(result.notices[0]).toContain('예약할 수 있는 동시성(0)')
  })

  it('0은 비상 차단 값이라 한도와 관계없이 쓰고 안내한다', () => {
    const result = decideReservedConcurrency('0', settings(10))
    expect(result.parameter).toBe('0')
    expect(result.notices).toHaveLength(1)
    expect(decideReservedConcurrency('0', null).parameter).toBe('0')
  })

  it('한도를 알 수 없으면 적용하지 않고 안내한다', () => {
    for (const unknown of [null, {}, { UnreservedConcurrentExecutions: Number.NaN }]) {
      const result = decideReservedConcurrency('5', unknown as never)
      expect(result.parameter).toBe('')
      expect(result.failures).toEqual([])
      expect(result.notices).toHaveLength(1)
    }
  })

  it('정수가 아닌 요청은 실패하고 값은 출력하지 않는다', () => {
    for (const bad of ['-1', '1.5', 'abc', `${SECRET}`, '1e3', '99999999999999999999']) {
      const result = decideReservedConcurrency(bad, settings(1000))
      expect(result.parameter, bad).toBe('')
      expect(result.failures.map((f) => f.code), bad).toEqual(['RESERVED_CONCURRENCY_INVALID'])
      expect(JSON.stringify(result)).not.toContain(SECRET)
    }
  })

  it('어떤 입력에서도 적용되는 값은 미예약 - 100 이하이거나 0이다', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 0, max: 5000 }), (requested, unreserved) => {
        const result = decideReservedConcurrency(String(requested), settings(unreserved))
        if (result.parameter !== '') {
          const applied = Number(result.parameter)
          expect(applied === 0 || applied <= unreserved - 100).toBe(true)
          expect(applied).toBe(requested)
        }
      }),
      { numRuns: 200 },
    )
  })
})

describe('runLocalChecks', () => {
  const goodEnv = {
    ARCANA_ALERT_EMAIL: 'team@example.com',
    ARCANA_ALLOWED_ORIGINS: 'http://localhost:5173,https://feature-taro.d1abc23.amplifyapp.com',
    ARCANA_MODEL_ID: 'amazon.nova-lite-v1:0',
    AWS_REGION: 'us-east-1',
  }
  const deps = (overrides: Partial<LocalDeps> = {}): LocalDeps => ({
    env: goodEnv,
    getBranch: () => 'feature/taro',
    fileExists: () => true,
    commandExists: () => true,
    ...overrides,
  })

  it('모든 조건이 맞으면 통과하고 허용 출처 목록을 돌려준다', () => {
    const result = runLocalChecks(deps())
    expect(result).toEqual({
      ok: true,
      failures: [],
      notices: [],
      origins: ['http://localhost:5173', 'https://feature-taro.d1abc23.amplifyapp.com'],
    })
  })

  it('출처와 모델 ID를 설정하지 않으면 기본값 안내와 함께 통과한다', () => {
    const result = runLocalChecks(deps({ env: { ARCANA_ALERT_EMAIL: 'team@example.com' } }))
    expect(result.ok).toBe(true)
    expect(result.notices).toHaveLength(1)
    expect(result.origins).toEqual([])
  })

  it('여러 실패를 한꺼번에 모아 돌려준다', () => {
    const result = runLocalChecks(
      deps({
        env: { AWS_REGION: 'eu-west-1', ARCANA_ALLOWED_ORIGINS: '*', ARCANA_MODEL_ID: 'us.amazon.nova-lite-v1:0' },
        getBranch: () => 'main',
        fileExists: (path) => path !== 'samconfig.toml',
        commandExists: (name) => name !== 'sam',
      }),
    )
    expect(result.ok).toBe(false)
    expect(result.failures.map((f) => f.code).sort()).toEqual(
      [
        'ALERT_EMAIL_MISSING',
        'BRANCH_NOT_ALLOWED',
        'FILE_MISSING',
        'MODEL_ID_INVALID',
        'ORIGIN_WILDCARD',
        'REGION_NOT_ALLOWED',
        'TOOL_MISSING',
      ].sort(),
    )
  })

  it('git 실패(브랜치 null), 필수 파일과 도구 누락은 각각 실패다', () => {
    const noBranch = runLocalChecks(deps({ getBranch: () => null }))
    expect(noBranch.failures.map((f) => f.code)).toEqual(['BRANCH_UNKNOWN'])

    const files: string[] = []
    runLocalChecks(deps({ fileExists: (p) => (files.push(p), true) }))
    expect(files).toEqual(['template.yaml', 'samconfig.toml'])

    const tools: string[] = []
    runLocalChecks(deps({ commandExists: (n) => (tools.push(n), true) }))
    expect(tools).toEqual(['git', 'sam', 'aws'])
  })

  it('결과 어디에도 환경 변수 값이 나타나지 않는다', () => {
    const result = runLocalChecks(
      deps({
        env: {
          ARCANA_ALERT_EMAIL: `${SECRET}`,
          ARCANA_ALLOWED_ORIGINS: `https://${SECRET}.example.com/path`,
          ARCANA_MODEL_ID: `${SECRET}`,
          AWS_REGION: `${SECRET}`,
          AWS_ACCESS_KEY_ID: SECRET,
          AWS_SECRET_ACCESS_KEY: SECRET,
          AWS_SESSION_TOKEN: SECRET,
        },
        getBranch: () => 'feature/taro',
      }),
    )
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })

  it('자격 증명 환경 변수를 읽지 않는다', () => {
    const touched: string[] = []
    const env = new Proxy({ ...goodEnv } as Record<string, string | undefined>, {
      get(target, key) {
        touched.push(String(key))
        return target[key as string]
      },
    })
    runLocalChecks(deps({ env }))
    // 읽는 변수는 검사 대상 다섯 개뿐이다. AWS_ACCESS_KEY_ID 같은 자격 증명 변수는 읽지 않는다.
    expect([...new Set(touched)].sort()).toEqual(
      ['ARCANA_ALERT_EMAIL', 'ARCANA_ALLOWED_ORIGINS', 'ARCANA_MODEL_ID', 'AWS_DEFAULT_REGION', 'AWS_REGION'].sort(),
    )
  })
})

describe('runAccountChecks (AWS 호출 모킹)', () => {
  const port = (overrides: Partial<AccountPort> = {}): AccountPort & {
    logging: ReturnType<typeof vi.fn>
    limit: ReturnType<typeof vi.fn>
  } => {
    const logging = vi.fn(async () => ({}))
    const limit = vi.fn(async () => ({ ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: 1000 }))
    return {
      logging,
      limit,
      getModelInvocationLoggingConfiguration: overrides.getModelInvocationLoggingConfiguration ?? logging,
      getLambdaAccountLimit: overrides.getLambdaAccountLimit ?? limit,
    }
  }

  it('로깅이 꺼져 있고 동시성 요청이 없으면 통과하며 한도 조회를 하지 않는다', async () => {
    const p = port()
    const result = await runAccountChecks(p)
    expect(result.ok).toBe(true)
    expect(result.reportReservedConcurrency).toBe('')
    expect(p.logging).toHaveBeenCalledTimes(1)
    expect(p.limit).not.toHaveBeenCalled()
  })

  it('요청 필드를 생략하거나 빈 값으로 주면 같은 결과다', async () => {
    for (const input of [{}, { reportReservedConcurrency: undefined }, { reportReservedConcurrency: '' }]) {
      const p = port()
      const result = await runAccountChecks(p, input)
      expect(result.reportReservedConcurrency).toBe('')
      expect(result.ok).toBe(true)
      expect(p.limit).not.toHaveBeenCalled()
    }
  })

  it('모델 호출 로깅이 켜져 있으면 거부한다', async () => {
    const p = port({ getModelInvocationLoggingConfiguration: async () => ({ loggingConfig: { s3Config: { bucketName: 'b' } } }) })
    const result = await runAccountChecks(p)
    expect(result.ok).toBe(false)
    expect(result.failures.map((f) => f.code)).toEqual(['INVOCATION_LOGGING_ENABLED'])
  })

  it('largeDataDeliveryS3Config나 audio 전달 플래그만 있어도 거부한다', async () => {
    for (const loggingConfig of [
      { cloudWatchConfig: { largeDataDeliveryS3Config: { bucketName: 'b' } } },
      { audioDataDeliveryEnabled: true },
    ]) {
      const p = port({ getModelInvocationLoggingConfiguration: async () => ({ loggingConfig }) })
      const result = await runAccountChecks(p)
      expect(result.ok).toBe(false)
      expect(result.failures.map((f) => f.code)).toEqual(['INVOCATION_LOGGING_ENABLED'])
    }
  })

  it('로깅 조회가 실패하면(권한 없음 등) 통과시키지 않고 오류 메시지를 담지 않는다', async () => {
    const p = port({
      getModelInvocationLoggingConfiguration: async () => {
        throw new Error(`AccessDenied ${SECRET}`)
      },
    })
    const result = await runAccountChecks(p)
    expect(result.ok).toBe(false)
    expect(result.failures.map((f) => f.code)).toEqual(['INVOCATION_LOGGING_CHECK_FAILED'])
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })

  it('로깅 응답을 해석할 수 없으면 거부한다', async () => {
    for (const response of ['weird', null, { loggingConfig: { textDataDeliveryEnabled: 'false' } }, { loggingConfig: { novel: 1 } }]) {
      const p = port({ getModelInvocationLoggingConfiguration: async () => response })
      expect((await runAccountChecks(p)).failures.map((f) => f.code), JSON.stringify(response)).toEqual([
        'INVOCATION_LOGGING_UNKNOWN',
      ])
    }
  })

  it('한도가 충분하면 요청한 예약 동시성을 SAM 파라미터 값으로 돌려준다', async () => {
    const p = port()
    const result = await runAccountChecks(p, { reportReservedConcurrency: '5' })
    expect(result).toMatchObject({ ok: true, reportReservedConcurrency: '5' })
    expect(p.limit).toHaveBeenCalledTimes(1)
  })

  it('결과 필드는 ReportReservedConcurrency 파라미터에 그대로 넘길 수 있는 문자열이다', async () => {
    for (const requested of ['0', '1', '5', '900']) {
      const result = await runAccountChecks(port(), { reportReservedConcurrency: requested })
      expect(typeof result.reportReservedConcurrency).toBe('string')
      expect(result.reportReservedConcurrency).toMatch(/^[0-9]*$/)
    }
  })

  it('이 모듈은 예약 동시성을 위한 환경 변수를 읽지 않는다', async () => {
    const original = process.env.ARCANA_RESERVED_CONCURRENCY
    process.env.ARCANA_RESERVED_CONCURRENCY = '7'
    try {
      const result = await runAccountChecks(port())
      expect(result.reportReservedConcurrency).toBe('')
    } finally {
      if (original === undefined) delete process.env.ARCANA_RESERVED_CONCURRENCY
      else process.env.ARCANA_RESERVED_CONCURRENCY = original
    }
  })

  it('한도가 부족하면 파라미터를 비우고 안내하되 배포를 막지 않는다', async () => {
    const p = port({ getLambdaAccountLimit: async () => ({ ConcurrentExecutions: 10, UnreservedConcurrentExecutions: 10 }) })
    const result = await runAccountChecks(p, { reportReservedConcurrency: '5' })
    expect(result.ok).toBe(true)
    expect(result.reportReservedConcurrency).toBe('')
    expect(result.notices.length).toBeGreaterThan(0)
  })

  it('한도 조회가 실패하면 적용하지 않고 안내하며 실패로 만들지 않는다', async () => {
    const p = port({
      getLambdaAccountLimit: async () => {
        throw new Error(SECRET)
      },
    })
    const result = await runAccountChecks(p, { reportReservedConcurrency: '5' })
    expect(result.ok).toBe(true)
    expect(result.reportReservedConcurrency).toBe('')
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })

  it('0은 한도 조회 없이 비상 차단 값으로 쓴다', async () => {
    const p = port()
    const result = await runAccountChecks(p, { reportReservedConcurrency: '0' })
    expect(result.reportReservedConcurrency).toBe('0')
    expect(p.limit).not.toHaveBeenCalled()
  })

  it('미예약 동시성에서 100을 남기는 규칙을 계정 검사 경로에서도 지킨다', async () => {
    const limit = async () => ({ ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: 1000 })
    const ok = await runAccountChecks(port({ getLambdaAccountLimit: limit }), { reportReservedConcurrency: '900' })
    expect(ok.reportReservedConcurrency).toBe('900')
    const tooMany = await runAccountChecks(port({ getLambdaAccountLimit: limit }), { reportReservedConcurrency: '901' })
    expect(tooMany.reportReservedConcurrency).toBe('')
    expect(tooMany.ok).toBe(true)
  })

  it('잘못된 동시성 값은 실패하고 값을 출력하지 않는다', async () => {
    const result = await runAccountChecks(port(), { reportReservedConcurrency: SECRET })
    expect(result.ok).toBe(false)
    expect(result.failures.map((f) => f.code)).toEqual(['RESERVED_CONCURRENCY_INVALID'])
    expect(JSON.stringify(result)).not.toContain(SECRET)
    expect(result.reportReservedConcurrency).toBe('')
  })
})

describe('createAwsCliAccountPort (명령 실행기 모킹)', () => {
  it('us-east-1과 JSON 출력으로 올바른 CLI 명령을 부르고 응답을 해석한다', async () => {
    const run = vi.fn(async (_file: string, args: string[]) => ({
      stdout: args[0] === 'bedrock' ? '{}' : JSON.stringify({ AccountLimit: { ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: 900 } }),
    }))
    const port = createAwsCliAccountPort(run)

    expect(await port.getModelInvocationLoggingConfiguration()).toEqual({})
    expect(await port.getLambdaAccountLimit()).toEqual({ ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: 900 })

    expect(run.mock.calls).toEqual([
      ['aws', ['bedrock', 'get-model-invocation-logging-configuration', '--region', 'us-east-1', '--output', 'json']],
      ['aws', ['lambda', 'get-account-settings', '--region', 'us-east-1', '--output', 'json']],
    ])
  })

  it('빈 출력은 설정 없음으로 추정하지 않고 실패로 전달한다', async () => {
    for (const stdout of ['', '  ', '\n']) {
      const empty = createAwsCliAccountPort(async () => ({ stdout }))
      await expect(empty.getModelInvocationLoggingConfiguration()).rejects.toThrow('AWS_CLI_OUTPUT_INVALID')
      await expect(empty.getLambdaAccountLimit()).rejects.toThrow('AWS_CLI_OUTPUT_INVALID')
    }
    // 빈 출력이면 계정 검사는 통과하지 않는다.
    const result = await runAccountChecks(createAwsCliAccountPort(async () => ({ stdout: '' })))
    expect(result.ok).toBe(false)
    expect(result.failures.map((f) => f.code)).toEqual(['INVOCATION_LOGGING_CHECK_FAILED'])
  })

  it('깨진 JSON, 문자열이 아닌 출력, 실행기 오류는 고정 이름의 오류로 바꿔 전달한다', async () => {
    const broken = createAwsCliAccountPort(async () => ({ stdout: 'not json' }))
    await expect(broken.getModelInvocationLoggingConfiguration()).rejects.toThrow('AWS_CLI_OUTPUT_INVALID')
    await expect(broken.getLambdaAccountLimit()).rejects.toThrow('AWS_CLI_OUTPUT_INVALID')

    const wrongType = createAwsCliAccountPort(async () => ({ stdout: 5 as never }))
    await expect(wrongType.getLambdaAccountLimit()).rejects.toThrow('AWS_CLI_FAILED')

    const failing = createAwsCliAccountPort(async () => {
      throw new Error('boom')
    })
    await expect(failing.getLambdaAccountLimit()).rejects.toThrow('AWS_CLI_FAILED')
  })

  it('CLI 원본 출력, stderr, 실행기 오류 메시지는 오류와 검사 결과에 나타나지 않는다', async () => {
    const leakyStdout = `{"oops": "${SECRET}"`
    const leakyError = Object.assign(new Error(`Command failed: aws ... ${SECRET}`), {
      stderr: `An error occurred (AccessDenied) ${SECRET}`,
      stdout: SECRET,
      cmd: `aws --secret ${SECRET}`,
    })

    for (const run of [
      async () => ({ stdout: leakyStdout }),
      async () => {
        throw leakyError
      },
    ]) {
      const port = createAwsCliAccountPort(run)
      for (const call of [() => port.getModelInvocationLoggingConfiguration(), () => port.getLambdaAccountLimit()]) {
        const caught = await call().then(
          () => null,
          (error: Error) => error,
        )
        expect(caught).not.toBeNull()
        expect(caught?.message).not.toContain(SECRET)
        expect(String(caught?.stack)).not.toContain(SECRET)
        expect(caught).not.toHaveProperty('stderr')
        expect(caught).not.toHaveProperty('cause')
      }
      const result = await runAccountChecks(port, { reportReservedConcurrency: '5' })
      expect(JSON.stringify(result)).not.toContain(SECRET)
    }
  })

  it('구조가 맞지 않는 한도 응답은 빈 한도로 처리해 예약을 적용하지 않는다', async () => {
    for (const body of ['{}', '{"AccountLimit": null}', '{"AccountLimit": 5}', '[]', '{"AccountLimit": {}}']) {
      const port = createAwsCliAccountPort(async (_file, args) => ({
        stdout: args[0] === 'bedrock' ? '{}' : body,
      }))
      const result = await runAccountChecks(port, { reportReservedConcurrency: '5' })
      expect(result.reportReservedConcurrency, body).toBe('')
      expect(result.ok, body).toBe(true)
    }
  })

  it('계정 검사와 연결하면 켜진 로깅을 거부한다', async () => {
    const port = createAwsCliAccountPort(async (_file, args) => ({
      stdout: args[0] === 'bedrock' ? JSON.stringify({ loggingConfig: { textDataDeliveryEnabled: true } }) : '{}',
    }))
    const result = await runAccountChecks(port)
    expect(result.failures.map((f) => f.code)).toEqual(['INVOCATION_LOGGING_ENABLED'])

    const large = createAwsCliAccountPort(async (_file, args) => ({
      stdout:
        args[0] === 'bedrock'
          ? JSON.stringify({ loggingConfig: { cloudWatchConfig: { largeDataDeliveryS3Config: { bucketName: 'b' } } } })
          : '{}',
    }))
    expect((await runAccountChecks(large)).failures.map((f) => f.code)).toEqual(['INVOCATION_LOGGING_ENABLED'])
  })
})
