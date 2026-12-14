/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Task 8.2: SAM 템플릿과 IAM 정책 검증
 *
 * 기대값은 template.yaml이 아니라 design.md와 requirements.md에서 가져왔다.
 * 허용 목록(리소스 종류, IAM 작업, 환경 변수, 파라미터)을 닫힌 집합으로 비교하므로
 * 의도하지 않은 리소스나 권한이 추가되면 테스트가 실패한다.
 *
 * Requirements: 1.3, 2.2, 2.3, 2.4, 2.9, 3.8, 5.1, 5.5, 5.6, 5.7, 6.1, 6.2, 6.4, 6.5, 6.6, 6.7,
 * 6.11, 6.12, 7.1~7.6, 8.1, 8.2, 8.10, 8.15, 9.1, 9.2, 9.11, 10.1~10.3, 13.1, 13.2
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import { EMF_NAMESPACE, buildMetricsLine } from '../src/log/logger'

// AWS Powertools for Lambda의 SAM ESM 호환성 예제와 같은 배너(SAM에서는 `js=` 항목의 목록으로 쓴다)
const ESM_REQUIRE_BANNER_JS = "import { createRequire } from 'module';const require = createRequire(import.meta.url);"
const ESM_REQUIRE_BANNER = [`js=${ESM_REQUIRE_BANNER_JS}`]

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const TEMPLATE_PATH = join(BACKEND_DIR, 'template.yaml')
const SAMCONFIG_PATH = join(BACKEND_DIR, 'samconfig.toml')

const templateText = readFileSync(TEMPLATE_PATH, 'utf8')
const samconfigText = readFileSync(SAMCONFIG_PATH, 'utf8')

// CloudFormation 단축 태그를 { Ref: ... } 형태의 JSON으로 읽는다.
const scalarTag = (name: string, key: string) => ({
  tag: `!${name}`,
  resolve: (value: string) => ({ [key]: value }),
})
const seqTag = (name: string, key: string) => ({
  tag: `!${name}`,
  collection: 'seq' as const,
  resolve: (seq: { toJSON(): unknown }) => ({ [key]: seq.toJSON() }),
})
const template: any = parse(templateText, {
  customTags: [
    scalarTag('Ref', 'Ref'),
    scalarTag('Sub', 'Fn::Sub'),
    scalarTag('GetAtt', 'Fn::GetAtt'),
    seqTag('If', 'Fn::If'),
    seqTag('Not', 'Fn::Not'),
    seqTag('Equals', 'Fn::Equals'),
    seqTag('Sub', 'Fn::Sub'),
  ] as never,
})

// 회원 기능(arcana-user-records)이 리소스를 추가해도 공개 `POST /report` 경로의 단언이 깨지지 않도록,
// 전체 템플릿을 세는 단언은 아래 공개 리소스 논리 ID 집합에 대해서만 수행한다.
// 이 집합은 기존 공개 리소스의 논리 ID이며 이름이나 종류를 바꾸면 테스트가 실패한다.
const PUBLIC_RESOURCE_TYPES: Record<string, string> = {
  ReportApi: 'AWS::Serverless::HttpApi',
  ReportFunction: 'AWS::Serverless::Function',
  ReportFunctionRole: 'AWS::IAM::Role',
  ReportFunctionLogGroup: 'AWS::Logs::LogGroup',
  ApiAccessLogGroup: 'AWS::Logs::LogGroup',
  AlertTopic: 'AWS::SNS::Topic',
  LambdaErrorsAlarm: 'AWS::CloudWatch::Alarm',
  Api5xxAlarm: 'AWS::CloudWatch::Alarm',
  BedrockThrottlesAlarm: 'AWS::CloudWatch::Alarm',
  MonthlyBudget: 'AWS::Budgets::Budget',
}
const PUBLIC_PARAMETERS = [
  'AlertEmail',
  'AllowedOrigins',
  'BedrockTimeoutMs',
  'BudgetLimitUsd',
  'EnvName',
  'MaxOutputTokens',
  'ModelId',
  'ReportReservedConcurrency',
  'RetryAfterSeconds',
  'Temperature',
]

const resources: Record<string, any> = template.Resources
const publicResources: Record<string, any> = Object.fromEntries(
  Object.keys(PUBLIC_RESOURCE_TYPES).map((id) => [id, resources[id]]),
)
// 공개 리소스만 JSON으로 직렬화한 문자열(주석 제외). 문자열 패턴 단언에 쓴다.
const publicText = JSON.stringify(publicResources)
const byType = (type: string): [string, any][] =>
  Object.entries(publicResources).filter(([, r]) => r?.Type === type)
const only = (type: string): any => {
  const found = byType(type)
  expect(found, `${type} 개수`).toHaveLength(1)
  return found[0][1]
}

const fn = resources.ReportFunction
const api = resources.ReportApi
const role = resources.ReportFunctionRole
const params: Record<string, any> = template.Parameters

// ---------------------------------------------------------------------------
// 리소스 구성
// ---------------------------------------------------------------------------

describe('template: 리소스 구성', () => {
  it('공개 리소스의 논리 ID와 종류가 바뀌지 않았다', () => {
    for (const [id, type] of Object.entries(PUBLIC_RESOURCE_TYPES)) {
      expect(resources[id], id).toBeDefined()
      expect(resources[id].Type, id).toBe(type)
    }
  })

  it('SAM 변환을 쓰고 허용된 리소스 종류와 개수만 정의한다', () => {
    expect(template.Transform).toBe('AWS::Serverless-2016-10-31')
    const counts: Record<string, number> = {}
    for (const r of Object.values(publicResources)) counts[r.Type] = (counts[r.Type] ?? 0) + 1
    expect(counts).toEqual({
      'AWS::Serverless::HttpApi': 1,
      'AWS::Serverless::Function': 1,
      'AWS::IAM::Role': 1,
      'AWS::Logs::LogGroup': 2,
      'AWS::SNS::Topic': 1,
      'AWS::CloudWatch::Alarm': 3,
      'AWS::Budgets::Budget': 1,
    })
  })

  it('사용자 입력이나 모델 응답을 저장할 수 있는 저장소 리소스와 권한이 없다', () => {
    const types = Object.values(publicResources).map((r: any) => r.Type as string)
    for (const type of types) {
      expect(type).not.toMatch(/DynamoDB|::S3::|RDS|SQS|Kinesis|Firehose|EFS|ElastiCache|OpenSearch|Glue|Athena/)
    }
    expect(publicText).not.toMatch(/dynamodb:|s3:/i)
  })

  it('HTTP API 유형이고 REST API 유형이 아니다', () => {
    expect(api.Type).toBe('AWS::Serverless::HttpApi')
    const types = Object.values(publicResources).map((r: any) => r.Type as string)
    expect(types).not.toContain('AWS::Serverless::Api')
    expect(types.some((t) => t.startsWith('AWS::ApiGateway::'))).toBe(false)
    expect(types).not.toContain('AWS::ApiGatewayV2::Api')
  })

  it('Lambda 함수는 ReportFunction 하나이고 업무 경로는 POST /report 하나다', () => {
    expect(byType('AWS::Serverless::Function').map(([id]) => id)).toEqual(['ReportFunction'])
    const events = fn.Properties.Events
    expect(Object.keys(events)).toHaveLength(1)
    const event = Object.values(events)[0] as any
    expect(event.Type).toBe('HttpApi')
    expect(event.Properties.Path).toBe('/report')
    expect(event.Properties.Method).toBe('POST')
    expect(event.Properties.ApiId).toEqual({ Ref: 'ReportApi' })
    // 다른 경로 정의 수단이 없다.
    expect(api.Properties.DefinitionBody).toBeUndefined()
    expect(api.Properties.DefinitionUri).toBeUndefined()
    expect(publicText.match(/"Path":/g)).toHaveLength(1)
  })

  it('API에 인증, 커스텀 도메인, 실행 주소 비활성화 같은 추가 설정이 없다', () => {
    expect(Object.keys(api.Properties).sort()).toEqual(
      [
        'AccessLogSettings',
        'CorsConfiguration',
        'DefaultRouteSettings',
        'Description',
        'RouteSettings',
      ].sort(),
    )
  })

  it('Outputs에 API 기본 주소(ApiBaseUrl)가 있다', () => {
    expect(Object.keys(template.Outputs)).toContain('ApiBaseUrl')
  })
})

// ---------------------------------------------------------------------------
// Lambda 함수와 빌드
// ---------------------------------------------------------------------------

describe('template: Report_Function과 esbuild 번들', () => {
  const p = fn.Properties

  it('핸들러, 코드 위치, 런타임, 메모리, 제한 시간이 명시되어 있다', () => {
    expect(p.Handler).toBe('report.handler')
    expect(p.Runtime).toBe('nodejs24.x')
    expect(p.MemorySize).toBe(512)
    expect(p.Timeout).toBe(27)
    expect(p.Architectures).toEqual(['x86_64'])
  })

  it('CodeUri는 템플릿 위치 기준으로 backend/를 가리키고 진입 파일과 package.json이 있다', () => {
    expect(p.CodeUri).toBe('./')
    const codeDir = resolve(dirname(TEMPLATE_PATH), p.CodeUri)
    expect(codeDir).toBe(resolve(BACKEND_DIR))
    expect(existsSync(join(codeDir, 'package.json'))).toBe(true)
    for (const entry of fn.Metadata.BuildProperties.EntryPoints) {
      expect(existsSync(join(codeDir, entry)), entry).toBe(true)
    }
    // Handler(report)와 진입 파일 이름이 대응한다.
    expect(fn.Metadata.BuildProperties.EntryPoints).toEqual(['src/handlers/report.ts'])
    const source = readFileSync(join(codeDir, 'src/handlers/report.ts'), 'utf8')
    expect(source).toMatch(/export const handler\b/)
  })

  it('esbuild는 ESM과 .mjs 출력, 소스맵 없음, AWS SDK 번들 포함 전략을 쓴다', () => {
    expect(fn.Metadata.BuildMethod).toBe('esbuild')
    expect(fn.Metadata.BuildProperties).toEqual({
      Minify: false,
      Target: 'es2022',
      Format: 'esm',
      OutExtension: ['.js=.mjs'],
      Banner: ESM_REQUIRE_BANNER,
      Sourcemap: false,
      EntryPoints: ['src/handlers/report.ts'],
    })
    // External이 없어야 SDK가 번들에 들어간다.
    expect(fn.Metadata.BuildProperties.External).toBeUndefined()
    expect(JSON.stringify(fn.Metadata)).not.toMatch(/External/)
  })

  it('ESM require shim: Banner.js가 createRequire로 require를 선언한다', () => {
    const banner = fn.Metadata.BuildProperties.Banner
    // SAM 빌더는 맵이 아니라 문자열 목록만 esbuild 옵션(--banner:js=...)으로 바꾼다.
    expect(Array.isArray(banner)).toBe(true)
    expect(banner).toEqual([`js=${ESM_REQUIRE_BANNER_JS}`])
    // ESM(.mjs)에는 require가 없으므로 배너가 있어야 번들에 포함된 SDK의 require() 호출이 동작한다.
    expect(fn.Metadata.BuildProperties.Format).toBe('esm')
    expect(fn.Metadata.BuildProperties.OutExtension).toEqual(['.js=.mjs'])
    expect(banner[0]).toContain('createRequire(import.meta.url)')
    expect(banner[0]).toMatch(/^js=import \{ createRequire \} from 'module';/)
  })

  it('번들에 넣을 Bedrock 런타임 SDK가 backend/package.json 의존성으로 선언되어 있다', () => {
    const pkg = JSON.parse(readFileSync(join(BACKEND_DIR, 'package.json'), 'utf8'))
    expect(pkg.type).toBe('module')
    expect(Object.keys(pkg.dependencies)).toContain('@aws-sdk/client-bedrock-runtime')
  })

  it('소스맵과 관련된 설정이 없다(NODE_OPTIONS, KMS)', () => {
    expect(publicText).not.toMatch(/NODE_OPTIONS|enable-source-maps/)
    expect(publicText).not.toMatch(/kms/i)
  })

  it('Bedrock 호출 제한 시간 상한이 Lambda 제한 시간보다 2초 이상 짧다', () => {
    const bedrockMaxMs = params.BedrockTimeoutMs.MaxValue
    expect(bedrockMaxMs).toBeLessThan(p.Timeout * 1000)
    expect(bedrockMaxMs).toBeLessThanOrEqual(p.Timeout * 1000 - 2000)
    expect(params.BedrockTimeoutMs.Default).toBeLessThanOrEqual(bedrockMaxMs)
  })

  it('로깅은 JSON, INFO, WARN이고 명시한 로그 그룹을 쓴다', () => {
    expect(p.LoggingConfig).toEqual({
      LogFormat: 'JSON',
      ApplicationLogLevel: 'INFO',
      SystemLogLevel: 'WARN',
      LogGroup: { Ref: 'ReportFunctionLogGroup' },
    })
  })

  it('예약 동시성은 파라미터가 있을 때만 적용한다', () => {
    expect(params.ReportReservedConcurrency.Default).toBe('')
    expect(template.Conditions.HasReservedConcurrency).toEqual({
      'Fn::Not': [{ 'Fn::Equals': [{ Ref: 'ReportReservedConcurrency' }, ''] }],
    })
    expect(p.ReservedConcurrentExecutions).toEqual({
      'Fn::If': ['HasReservedConcurrency', { Ref: 'ReportReservedConcurrency' }, { Ref: 'AWS::NoValue' }],
    })
  })

  it('환경 변수는 Model_Config 다섯 개이고 모두 파라미터에서 온다', () => {
    const variables = p.Environment.Variables
    expect(variables).toEqual({
      MODEL_ID: { Ref: 'ModelId' },
      MAX_OUTPUT_TOKENS: { Ref: 'MaxOutputTokens' },
      TEMPERATURE: { Ref: 'Temperature' },
      BEDROCK_TIMEOUT_MS: { Ref: 'BedrockTimeoutMs' },
      RETRY_AFTER_SECONDS: { Ref: 'RetryAfterSeconds' },
    })
    for (const value of Object.values(variables) as any[]) {
      expect(params[value.Ref], value.Ref).toBeDefined()
    }
  })

  it('Report_Function에 별도 정책, 관리형 정책, VPC, 레이어가 붙어 있지 않다', () => {
    expect(p.Role).toEqual({ 'Fn::GetAtt': 'ReportFunctionRole.Arn' })
    for (const key of ['Policies', 'ManagedPolicyArns', 'VpcConfig', 'Layers', 'FileSystemConfigs', 'DeadLetterQueue']) {
      expect(p[key], key).toBeUndefined()
    }
  })
})

// ---------------------------------------------------------------------------
// IAM 최소 권한
// ---------------------------------------------------------------------------

describe('template: IAM 최소 권한', () => {
  const policies: any[] = role.Properties.Policies
  const statements: any[] = policies.flatMap((pol) => {
    const s = pol.PolicyDocument.Statement
    return Array.isArray(s) ? s : [s]
  })
  const toArray = (v: unknown) => (Array.isArray(v) ? v : [v])

  it('전용 역할 하나이고 Lambda 서비스만 맡을 수 있다', () => {
    expect(byType('AWS::IAM::Role')).toHaveLength(1)
    expect(byType('AWS::IAM::Policy')).toHaveLength(0)
    expect(byType('AWS::IAM::ManagedPolicy')).toHaveLength(0)
    const assume = role.Properties.AssumeRolePolicyDocument.Statement
    expect(assume).toEqual([
      { Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' },
    ])
  })

  it('관리형 정책과 권한 경계를 쓰지 않고 인라인 정책 두 개만 둔다', () => {
    expect(role.Properties.ManagedPolicyArns).toBeUndefined()
    expect(role.Properties.PermissionsBoundary).toBeUndefined()
    // 주석에는 이 이름이 설명으로 나올 수 있으므로 주석을 뺀 본문만 검사한다.
    expect(publicText).not.toMatch(/AWSLambdaBasicExecutionRole|arn:aws:iam::aws:policy/)
    expect(policies).toHaveLength(2)
    expect(policies.map((x) => x.PolicyName)).toEqual(['InvokeFoundationModel', 'WriteReportLogs'])
  })

  it('허용 작업은 bedrock:InvokeModel, logs:CreateLogStream, logs:PutLogEvents 세 개뿐이다', () => {
    const actions = statements.flatMap((s) => toArray(s.Action)).sort()
    expect(actions).toEqual(['bedrock:InvokeModel', 'logs:CreateLogStream', 'logs:PutLogEvents'])
    for (const s of statements) {
      expect(s.Effect).toBe('Allow')
      expect(s.NotAction).toBeUndefined()
      expect(s.NotResource).toBeUndefined()
      expect(s.Condition).toBeUndefined()
      expect(s.Principal).toBeUndefined()
    }
  })

  it('Bedrock 권한은 InvokeModel 하나와 us-east-1 Foundation Model ARN 하나로 한정된다', () => {
    const bedrock = statements.filter((s) => toArray(s.Action).some((a: string) => a.startsWith('bedrock:')))
    expect(bedrock).toHaveLength(1)
    expect(bedrock[0].Action).toBe('bedrock:InvokeModel')
    // 모델 ID는 파라미터에서 만들어져 환경 변수와 함께 바뀐다.
    expect(bedrock[0].Resource).toEqual({
      'Fn::Sub': 'arn:aws:bedrock:us-east-1::foundation-model/${ModelId}',
    })
    const resource = bedrock[0].Resource['Fn::Sub'] as string
    expect(resource).not.toMatch(/inference-profile|application-inference|\*/)
    expect(resource.match(/\$\{/g)).toHaveLength(1)
    expect(fn.Properties.Environment.Variables.MODEL_ID).toEqual({ Ref: 'ModelId' })
  })

  it('로그 권한은 Lambda 로그 그룹 하나의 ARN으로만 한정된다', () => {
    const logs = statements.filter((s) => toArray(s.Action).some((a: string) => a.startsWith('logs:')))
    expect(logs).toHaveLength(1)
    expect(toArray(logs[0].Action).sort()).toEqual(['logs:CreateLogStream', 'logs:PutLogEvents'])
    expect(logs[0].Resource).toEqual({ 'Fn::GetAtt': 'ReportFunctionLogGroup.Arn' })
    // 같은 로그 그룹을 함수 로깅 설정이 쓴다. API 접근 로그 그룹은 포함되지 않는다.
    expect(fn.Properties.LoggingConfig.LogGroup).toEqual({ Ref: 'ReportFunctionLogGroup' })
    expect(JSON.stringify(logs[0])).not.toContain('ApiAccessLogGroup')
  })

  it('정책 문서 어디에도 와일드카드 리소스나 작업이 없다', () => {
    for (const s of statements) {
      for (const r of toArray(s.Resource)) {
        expect(JSON.stringify(r)).not.toContain('*')
      }
      for (const a of toArray(s.Action)) expect(a).not.toContain('*')
    }
    expect(JSON.stringify(role.Properties)).not.toMatch(/"Resource":\s*("\*"|\["\*")/)
  })

  it('Lambda 역할에 Bedrock 조회 권한이 없다', () => {
    const text = JSON.stringify(policies)
    expect(text).not.toMatch(/GetFoundationModel|ListFoundationModels|GetFoundationModelAvailability/)
  })
})

// ---------------------------------------------------------------------------
// CORS, 스로틀, 접근 로그
// ---------------------------------------------------------------------------

describe('template: HTTP API 설정', () => {
  const props = api.Properties

  it('CORS 출처는 파라미터이고 와일드카드가 없으며 메서드와 헤더가 정확히 일치한다', () => {
    const cors = props.CorsConfiguration
    expect(cors.AllowOrigins).toEqual({ Ref: 'AllowedOrigins' })
    expect(JSON.stringify(cors)).not.toContain('*')
    expect(cors.AllowMethods).toEqual(['POST', 'OPTIONS'])
    expect(cors.AllowHeaders.map((h: string) => h.toLowerCase())).toEqual(['content-type'])
    expect(cors.ExposeHeaders.map((h: string) => h.toLowerCase())).toEqual(['retry-after'])
    expect(cors.AllowCredentials).toBeUndefined()
    expect(cors.MaxAge).toBeGreaterThan(0)
    expect(Object.keys(cors).sort()).toEqual(
      ['AllowHeaders', 'AllowMethods', 'AllowOrigins', 'ExposeHeaders', 'MaxAge'].sort(),
    )
  })

  it('AllowedOrigins 파라미터는 목록형이고 기본값이 localhost:5173 하나다', () => {
    expect(params.AllowedOrigins.Type).toBe('CommaDelimitedList')
    expect(params.AllowedOrigins.Default).toBe('http://localhost:5173')
    expect(params.AllowedOrigins.Default).not.toContain('*')
  })

  it('스테이지 기본 스로틀과 POST /report 별도 스로틀이 있고 별도 값이 더 낮다', () => {
    const def = props.DefaultRouteSettings
    expect(def).toEqual({ ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 })
    expect(Object.keys(props.RouteSettings)).toEqual(['POST /report'])
    const route = props.RouteSettings['POST /report']
    expect(route).toEqual({ ThrottlingRateLimit: 0.5, ThrottlingBurstLimit: 2 })
    expect(route.ThrottlingRateLimit).toBeLessThan(def.ThrottlingRateLimit)
    expect(route.ThrottlingBurstLimit).toBeLessThan(def.ThrottlingBurstLimit)
  })

  it('접근 로그 형식에는 허용된 여섯 필드만 있고 IP와 본문이 없다', () => {
    const log = props.AccessLogSettings
    expect(log.DestinationArn).toEqual({ 'Fn::GetAtt': 'ApiAccessLogGroup.Arn' })
    const format = JSON.parse(log.Format)
    expect(Object.keys(format).sort()).toEqual(
      ['integrationLatency', 'integrationStatus', 'requestId', 'responseLength', 'routeKey', 'status'].sort(),
    )
    expect(log.Format).not.toMatch(/sourceIp|identity|userAgent|requestBody|responseBody|body|header|querystring/i)
    for (const value of Object.values(format) as string[]) expect(value).toMatch(/^\$context\.[A-Za-z]+$/)
  })
})

// ---------------------------------------------------------------------------
// 로그 그룹, 경보, 예산
// ---------------------------------------------------------------------------

describe('template: 로그 보존, 경보, 예산', () => {
  it('로그 그룹 두 개의 보존 기간은 14일이다', () => {
    const groups = byType('AWS::Logs::LogGroup')
    expect(groups.map(([id]) => id).sort()).toEqual(['ApiAccessLogGroup', 'ReportFunctionLogGroup'])
    for (const [, group] of groups) {
      expect(group.Properties.RetentionInDays).toBe(14)
    }
  })

  it('경보 세 개가 설계의 지표, 임계값, 알림 대상과 일치한다', () => {
    const alarms = Object.fromEntries(byType('AWS::CloudWatch::Alarm').map(([id, r]) => [id, r.Properties]))
    expect(Object.keys(alarms).sort()).toEqual(['Api5xxAlarm', 'BedrockThrottlesAlarm', 'LambdaErrorsAlarm'])

    for (const alarm of Object.values(alarms) as any[]) {
      expect(alarm.Statistic).toBe('Sum')
      expect(alarm.Period).toBe(300)
      expect(alarm.EvaluationPeriods).toBe(1)
      expect(alarm.ComparisonOperator).toBe('GreaterThanOrEqualToThreshold')
      expect(alarm.AlarmActions).toEqual([{ Ref: 'AlertTopic' }])
    }

    expect(alarms.LambdaErrorsAlarm).toMatchObject({
      Namespace: 'AWS/Lambda',
      MetricName: 'Errors',
      Threshold: 1,
      Dimensions: [{ Name: 'FunctionName', Value: { Ref: 'ReportFunction' } }],
    })
    expect(alarms.Api5xxAlarm).toMatchObject({
      Namespace: 'AWS/ApiGateway',
      MetricName: '5xx',
      Threshold: 3,
      Dimensions: [
        { Name: 'ApiId', Value: { Ref: 'ReportApi' } },
        { Name: 'Stage', Value: '$default' },
      ],
    })
    expect(alarms.BedrockThrottlesAlarm).toMatchObject({
      Namespace: 'Arcana/Report',
      MetricName: 'BedrockThrottles',
      Threshold: 5,
    })
    // 사용자 지정 지표는 차원이 없다(요구사항 10.4).
    expect(alarms.BedrockThrottlesAlarm.Dimensions).toBeUndefined()
  })

  it('사용자 지정 경보의 네임스페이스와 지표 이름은 로거가 내보내는 값과 같다', () => {
    const line = JSON.parse(buildMetricsLine({ throttles: 1 }, 0))
    const emf = line._aws.CloudWatchMetrics[0]
    expect(emf.Namespace).toBe(EMF_NAMESPACE)
    expect(emf.Dimensions).toEqual([[]])
    const alarm = resources.BedrockThrottlesAlarm.Properties
    expect(alarm.Namespace).toBe(emf.Namespace)
    expect(emf.Metrics.map((m: { Name: string }) => m.Name)).toContain(alarm.MetricName)
  })

  it('SNS 주제는 이메일 구독 하나이고 주소는 파라미터다', () => {
    const topic = only('AWS::SNS::Topic')
    expect(topic.Properties.Subscription).toEqual([{ Protocol: 'email', Endpoint: { Ref: 'AlertEmail' } }])
    expect(params.AlertEmail.Default).toBeUndefined()
    // 템플릿에 실제 이메일 주소를 쓰지 않는다.
    expect(templateText).not.toMatch(/[A-Za-z0-9._-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/)
  })

  it('월 예산은 50, 80, 100% 이메일 알림이고 한도는 파라미터다', () => {
    const budget = only('AWS::Budgets::Budget').Properties
    expect(budget.Budget).toMatchObject({
      BudgetType: 'COST',
      TimeUnit: 'MONTHLY',
      BudgetLimit: { Amount: { Ref: 'BudgetLimitUsd' }, Unit: 'USD' },
    })
    const notifications = budget.NotificationsWithSubscribers
    expect(notifications.map((n: any) => n.Notification.Threshold)).toEqual([50, 80, 100])
    for (const n of notifications) {
      expect(n.Notification.NotificationType).toBe('ACTUAL')
      expect(n.Notification.ThresholdType).toBe('PERCENTAGE')
      expect(n.Subscribers).toEqual([{ SubscriptionType: 'EMAIL', Address: { Ref: 'AlertEmail' } }])
    }
  })
})

// ---------------------------------------------------------------------------
// 파라미터와 모델 ID
// ---------------------------------------------------------------------------

describe('template: 파라미터', () => {
  it('기존 공개 파라미터 열 개가 모두 있고 이름이 바뀌지 않았다', () => {
    expect(PUBLIC_PARAMETERS).toHaveLength(10)
    for (const name of PUBLIC_PARAMETERS) expect(params[name], name).toBeDefined()
  })

  it('Model_Config 파라미터의 기본값과 범위가 설계 표와 같다', () => {
    expect(params.MaxOutputTokens).toMatchObject({ Type: 'Number', Default: 2000, MinValue: 256, MaxValue: 4000 })
    expect(params.Temperature).toMatchObject({ Type: 'Number', Default: 0.4, MinValue: 0, MaxValue: 1 })
    expect(params.BedrockTimeoutMs).toMatchObject({ Type: 'Number', Default: 22000, MinValue: 1000, MaxValue: 25000 })
    expect(params.RetryAfterSeconds).toMatchObject({ Type: 'Number', Default: 15, MinValue: 1, MaxValue: 120 })
    expect(params.BudgetLimitUsd.Default).toBe(10)
  })

  it('ModelId는 직접 호출 Foundation Model ID만 받는 AllowedPattern을 가진다', () => {
    const pattern = new RegExp(params.ModelId.AllowedPattern)
    expect(params.ModelId.Default).toBe('amazon.nova-lite-v1:0')
    expect(pattern.test(params.ModelId.Default)).toBe(true)
    for (const ok of ['amazon.nova-lite-v1:0', 'anthropic.claude-3-haiku-20240307-v1:0', 'meta.llama3-8b-instruct-v1:0']) {
      expect(pattern.test(ok), ok).toBe(true)
    }
    for (const bad of [
      'us.amazon.nova-lite-v1:0',
      'us-gov.amazon.nova-lite-v1:0',
      'eu.amazon.nova-lite-v1:0',
      'apac.amazon.nova-lite-v1:0',
      'jp.amazon.nova-lite-v1:0',
      'au.amazon.nova-lite-v1:0',
      'ca.amazon.nova-lite-v1:0',
      'global.anthropic.claude-sonnet-4-v1:0',
      'arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0',
      'arn:aws:bedrock:us-east-1:123456789012:inference-profile/x',
      'amazon.nova-lite-v1:0/extra',
      'nodots',
      '',
    ]) {
      expect(pattern.test(bad), bad).toBe(false)
    }
  })

  it('모델 ID는 템플릿에서 파라미터 기본값 한 곳에만 적혀 있고 backend/src에는 없다', () => {
    // `import.meta.url`(ESM 배너)의 `meta.url`은 모델 ID가 아니므로 `import.` 바로 뒤의 `meta.`만 제외한다.
    const modelIdLiteral = /(?<!import\.)\b(amazon|anthropic|meta|mistral|cohere|ai21|deepseek|writer|stability)\.[a-z0-9][a-z0-9.-]*(:[0-9]+)?/g
    expect(templateText.match(modelIdLiteral)).toEqual(['amazon.nova-lite-v1:0'])

    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = join(dir, name)
        return statSync(full).isDirectory() ? walk(full) : /\.(ts|tsx|js|mjs)$/.test(name) ? [full] : []
      })
    for (const file of walk(join(BACKEND_DIR, 'src'))) {
      expect(readFileSync(file, 'utf8').match(modelIdLiteral) ?? [], file).toEqual([])
    }
  })
})

// ---------------------------------------------------------------------------
// 리전, 이름, 태그, samconfig
// ---------------------------------------------------------------------------

describe('template와 samconfig: 리전, 이름, 태그', () => {
  const regionPattern = /\b(?:us|eu|ap|sa|ca|me|af|il|mx)(?:-gov)?-(?:north|south|east|west|central|northeast|southeast|northwest|southwest)-\d\b/g

  it('리전은 us-east-1뿐이고 ap-northeast-2를 쓰지 않는다', () => {
    expect(templateText).not.toContain('ap-northeast-2')
    expect(samconfigText).not.toContain('ap-northeast-2')
    for (const text of [templateText, samconfigText]) {
      for (const region of text.match(regionPattern) ?? []) expect(region).toBe('us-east-1')
    }
    const regionLines = samconfigText.split(/\r?\n/).filter((l) => /^\s*region\s*=/.test(l))
    expect(regionLines.length).toBeGreaterThan(0)
    for (const line of regionLines) expect(line.trim()).toBe('region = "us-east-1"')
  })

  it('samconfig는 스택 이름, S3 자동 관리, IAM 권한, 브랜치 태그를 지정하고 비밀 값이 없다', () => {
    expect(samconfigText).toMatch(/^stack_name = "arcana-dev-backend"$/m)
    expect(samconfigText).toMatch(/^resolve_s3 = true$/m)
    expect(samconfigText).toMatch(/^capabilities = "CAPABILITY_IAM"$/m)
    expect(samconfigText).toMatch(/^tags = "Branch=feature\/taro"$/m)
    expect(samconfigText).not.toMatch(/CAPABILITY_(NAMED_IAM|AUTO_EXPAND)/)
    // 이메일, 출처 URL, 자격 증명은 파일에 쓰지 않는다(주석 제외).
    const body = samconfigText
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith('#'))
      .join('\n')
    expect(body).not.toMatch(/@|https?:\/\/|parameter_overrides|AKIA|secret|token/i)
  })

  it('리소스와 스택 이름에 환경 접두사가 들어간다', () => {
    const names: [string, string][] = [
      ['함수', fn.Properties.FunctionName],
      ['함수 로그 그룹', resources.ReportFunctionLogGroup.Properties.LogGroupName],
      ['접근 로그 그룹', resources.ApiAccessLogGroup.Properties.LogGroupName],
      ['SNS 주제', resources.AlertTopic.Properties.TopicName],
      ['예산', resources.MonthlyBudget.Properties.Budget.BudgetName],
      ...byType('AWS::CloudWatch::Alarm').map(
        ([id, r]) => [`경보 ${id}`, r.Properties.AlarmName] as [string, string],
      ),
    ]
    for (const [label, name] of names) {
      const text = (name as any)['Fn::Sub'] as string
      expect(text, label).toContain('${EnvName}')
      expect(text, label).toMatch(/arcana-\$\{EnvName\}/)
    }
    expect(samconfigText).toMatch(/stack_name = "arcana-[a-z0-9-]+-backend"/)
  })

  it('브랜치 태그는 feature/taro뿐이다', () => {
    expect(template.Globals.Function.Tags).toEqual({ Branch: 'feature/taro' })
    expect(template.Globals.HttpApi.Tags).toEqual({ Branch: 'feature/taro' })
    for (const text of [templateText, samconfigText]) {
      for (const match of text.match(/feature\/[\w.-]+/g) ?? []) expect(match).toBe('feature/taro')
      expect(text).not.toMatch(/\bBranch[:=]\s*"?(?!feature\/taro)\S/)
    }
  })

  it('Bedrock 모델 호출 로깅 리소스나 설정이 없다', () => {
    expect(templateText).not.toMatch(/ModelInvocationLogging|invocation-logging|PutModelInvocationLoggingConfiguration/i)
  })
})
