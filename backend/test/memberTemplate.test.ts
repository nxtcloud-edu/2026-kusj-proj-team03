/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 회원 기록 DynamoDB 테이블 템플릿 검증 (task 1.26).
 * 키 스키마, TTL, 온디맨드, PITR 비활성, 삭제 보호, Retain, GSI 없음, 물리 이름 미고정,
 * 보존 기간 운영 값 미포함, 공개 리소스와 분리를 확인한다.
 *
 * Requirements: 4.8, 16.7, 14.7
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'

const TEMPLATE_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'template.yaml')

const scalarTag = (name: string, key: string) => ({
  tag: `!${name}`,
  resolve: (value: string) => ({ [key]: value }),
})
const seqTag = (name: string, key: string) => ({
  tag: `!${name}`,
  collection: 'seq' as const,
  resolve: (seq: { toJSON(): unknown }) => ({ [key]: seq.toJSON() }),
})
const template: any = parse(readFileSync(TEMPLATE_PATH, 'utf8'), {
  customTags: [
    scalarTag('Ref', 'Ref'),
    scalarTag('Sub', 'Fn::Sub'),
    scalarTag('GetAtt', 'Fn::GetAtt'),
    seqTag('If', 'Fn::If'),
    seqTag('Not', 'Fn::Not'),
    seqTag('Equals', 'Fn::Equals'),
    seqTag('Sub', 'Fn::Sub'),
    seqTag('Join', 'Fn::Join'),
  ] as never,
})

const resources: Record<string, any> = template.Resources
const tables = Object.entries(resources).filter(([, r]) => r?.Type === 'AWS::DynamoDB::Table')
const table = resources.MemberRecordsTable
const props = table.Properties

describe('MemberRecordsTable', () => {
  it('DynamoDB 테이블은 MemberRecordsTable 하나뿐이다', () => {
    expect(tables.map(([id]) => id)).toEqual(['MemberRecordsTable'])
  })

  it('키 스키마는 pk(HASH), sk(RANGE) 문자열이다', () => {
    expect(props.KeySchema).toEqual([
      { AttributeName: 'pk', KeyType: 'HASH' },
      { AttributeName: 'sk', KeyType: 'RANGE' },
    ])
    expect(props.AttributeDefinitions).toEqual([
      { AttributeName: 'pk', AttributeType: 'S' },
      { AttributeName: 'sk', AttributeType: 'S' },
    ])
  })

  it('GSI와 LSI가 없다', () => {
    expect(props.GlobalSecondaryIndexes).toBeUndefined()
    expect(props.LocalSecondaryIndexes).toBeUndefined()
  })

  it('TTL 속성은 expiresAt이고 켜져 있다', () => {
    expect(props.TimeToLiveSpecification).toEqual({ AttributeName: 'expiresAt', Enabled: true })
  })

  it('온디맨드이고 프로비저닝 용량이 없다', () => {
    expect(props.BillingMode).toBe('PAY_PER_REQUEST')
    expect(props.ProvisionedThroughput).toBeUndefined()
  })

  it('PITR은 비활성이다', () => {
    expect(props.PointInTimeRecoverySpecification).toEqual({ PointInTimeRecoveryEnabled: false })
  })

  it('삭제 보호가 켜져 있고 Retain 정책이 있다', () => {
    expect(props.DeletionProtectionEnabled).toBe(true)
    expect(table.DeletionPolicy).toBe('Retain')
    expect(table.UpdateReplacePolicy).toBe('Retain')
  })

  it('물리 이름을 고정하지 않는다', () => {
    expect(props.TableName).toBeUndefined()
  })

  it('보존 기간 운영 값이 템플릿에 없다', () => {
    const text = JSON.stringify(table)
    expect(text).not.toMatch(/retention|months|ttlDays|RetentionInDays/i)
    // 속성 이름 외의 TTL 설정이 없다.
    expect(Object.keys(props.TimeToLiveSpecification).sort()).toEqual(['AttributeName', 'Enabled'])
  })

  it('암호화는 기본값을 쓰고 고객 관리형 키를 지정하지 않는다', () => {
    expect(props.SSESpecification).toBeUndefined()
  })

  it('회원 함수와 그 역할만 이 테이블을 참조한다(공개 리소스와 출력은 참조하지 않는다)', () => {
    const referrers = Object.entries(resources)
      .filter(([id, r]) => id !== 'MemberRecordsTable' && JSON.stringify(r).includes('MemberRecordsTable'))
      .map(([id]) => id)
      .sort()
    // task 1.29: 삭제 워커와 그 역할도 테이블을 쓴다.
    expect(referrers).toEqual(['AccountDeletionFunction', 'AccountDeletionFunctionRole', 'MeFunction', 'MeFunctionRole'])
    expect(JSON.stringify(template.Outputs)).not.toContain('MemberRecordsTable')
  })
})

// ---------------------------------------------------------------------------
// Cognito 사용자 풀, 클라이언트, 도메인 (task 1.27). Requirements: 2.1~2.3
// ---------------------------------------------------------------------------
const pool = resources.MemberUserPool
const client = resources.MemberUserPoolClient
const domain = resources.MemberUserPoolDomain
const params: Record<string, any> = template.Parameters

describe('MemberUserPool', () => {
  it('Cognito 사용자 풀은 하나, 클라이언트는 하나, 도메인은 하나다', () => {
    const count = (type: string) => Object.values(resources).filter((r: any) => r?.Type === type).length
    expect(count('AWS::Cognito::UserPool')).toBe(1)
    expect(count('AWS::Cognito::UserPoolClient')).toBe(1)
    expect(count('AWS::Cognito::UserPoolDomain')).toBe(1)
    expect(Object.keys(resources).filter((id) => /IdentityProvider|IdentityPool/.test(resources[id].Type))).toEqual([])
  })

  it('이메일로 로그인하고 이메일 확인을 요구하며 필수 속성은 email뿐이다', () => {
    const p = pool.Properties
    expect(p.UsernameAttributes).toEqual(['email'])
    expect(p.AutoVerifiedAttributes).toEqual(['email'])
    expect(p.Schema).toEqual([{ Name: 'email', AttributeDataType: 'String', Required: true, Mutable: true }])
    expect(p.AdminCreateUserConfig).toEqual({ AllowAdminCreateUserOnly: false })
  })

  it('비밀번호는 길이 10 이상이고 조합 규칙이 없다', () => {
    expect(pool.Properties.Policies.PasswordPolicy).toEqual({
      MinimumLength: 10,
      RequireLowercase: false,
      RequireUppercase: false,
      RequireNumbers: false,
      RequireSymbols: false,
    })
  })

  it('MFA 끔, 이메일 복구, 기본 이메일 발송, 삭제 보호, 고급 보안 없음', () => {
    const p = pool.Properties
    expect(p.MfaConfiguration).toBe('OFF')
    expect(p.AccountRecoverySetting).toEqual({ RecoveryMechanisms: [{ Name: 'verified_email', Priority: 1 }] })
    expect(p.EmailConfiguration).toEqual({ EmailSendingAccount: 'COGNITO_DEFAULT' })
    expect(p.DeletionProtection).toBe('ACTIVE')
    expect(p.UserPoolAddOns).toBeUndefined()
    expect(p.UserPoolName).toBeUndefined()
  })

  it('Retain 정책이 있다', () => {
    expect(pool.DeletionPolicy).toBe('Retain')
    expect(pool.UpdateReplacePolicy).toBe('Retain')
  })
})

describe('MemberUserPoolClient', () => {
  const p = client.Properties

  it('공개 클라이언트이고 인증 코드 부여만 허용한다', () => {
    expect(p.UserPoolId).toEqual({ Ref: 'MemberUserPool' })
    expect(p.GenerateSecret).toBe(false)
    expect(p.AllowedOAuthFlowsUserPoolClient).toBe(true)
    expect(p.AllowedOAuthFlows).toEqual(['code'])
    expect(p.AllowedOAuthScopes).toEqual(['openid', 'email'])
    expect(JSON.stringify(p)).not.toMatch(/implicit|aws\.cognito\.signin\.user\.admin|ALLOW_USER_PASSWORD_AUTH|ALLOW_ADMIN/)
  })

  it('소셜 로그인 없이 Cognito 자체 계정만 쓴다', () => {
    expect(p.SupportedIdentityProviders).toEqual(['COGNITO'])
  })

  it('사용자 존재 오류를 숨기고 토큰 폐기를 켠다', () => {
    expect(p.PreventUserExistenceErrors).toBe('ENABLED')
    expect(p.EnableTokenRevocation).toBe(true)
  })

  it('토큰 유효 시간은 파라미터로 주입되고 단위가 지정된다', () => {
    expect(p.AccessTokenValidity).toEqual({ Ref: 'CognitoAccessTokenMinutes' })
    expect(p.IdTokenValidity).toEqual({ Ref: 'CognitoIdTokenMinutes' })
    expect(p.RefreshTokenValidity).toEqual({ Ref: 'CognitoRefreshTokenDays' })
    expect(p.TokenValidityUnits).toEqual({ AccessToken: 'minutes', IdToken: 'minutes', RefreshToken: 'days' })
    expect(params.CognitoAccessTokenMinutes.Default).toBe(60)
    expect(params.CognitoIdTokenMinutes.Default).toBe(60)
    expect(params.CognitoRefreshTokenDays.Default).toBe(1)
  })

  it('콜백, 로그아웃 URL은 파라미터이고 기본값은 비어 있다(실제 URL 없음)', () => {
    expect(p.CallbackURLs['Fn::If'][1]).toEqual({ Ref: 'CognitoCallbackUrls' })
    expect(p.LogoutURLs['Fn::If'][1]).toEqual({ Ref: 'CognitoLogoutUrls' })
    expect(params.CognitoCallbackUrls.Default).toBe('')
    expect(params.CognitoLogoutUrls.Default).toBe('')
    expect(JSON.stringify(p)).not.toMatch(/https?:\/\//)
  })
})

describe('MemberUserPoolDomain', () => {
  it('접두사는 파라미터이고 비어 있으면 만들지 않는다', () => {
    expect(domain.Properties.UserPoolId).toEqual({ Ref: 'MemberUserPool' })
    expect(domain.Properties.Domain).toEqual({ Ref: 'CognitoDomainPrefix' })
    expect(domain.Condition).toBe('HasCognitoDomainPrefix')
    expect(params.CognitoDomainPrefix.Default).toBe('')
    expect(new RegExp(params.CognitoDomainPrefix.AllowedPattern).test('')).toBe(true)
    expect(new RegExp(params.CognitoDomainPrefix.AllowedPattern).test('Bad_Prefix')).toBe(false)
  })
})

describe('Cognito와 공개 리소스 분리', () => {
  it('Cognito 리소스는 MemberApi의 Authorizer만 참조하고 출력에는 나오지 않는다', () => {
    const ids = ['MemberUserPool', 'MemberUserPoolClient', 'MemberUserPoolDomain']
    for (const [id, r] of Object.entries(resources)) {
      if (ids.includes(id) || id === 'MemberApi') continue
      for (const target of ids) {
        // task 1.29: 삭제 워커와 그 역할만 사용자 풀(클라이언트와 도메인은 아님)을 참조한다.
        if (target === 'MemberUserPool' && (id === 'AccountDeletionFunction' || id === 'AccountDeletionFunctionRole')) continue
        expect(JSON.stringify(r), `${id}->${target}`).not.toContain(target)
      }
    }
    expect(JSON.stringify(template.Outputs)).not.toMatch(/MemberUserPool/)
  })

  it('기존 공개 파라미터 열 개는 그대로 있다', () => {
    for (const name of ['EnvName', 'AllowedOrigins', 'ModelId', 'MaxOutputTokens', 'Temperature', 'BedrockTimeoutMs', 'RetryAfterSeconds', 'ReportReservedConcurrency', 'BudgetLimitUsd', 'AlertEmail']) {
      expect(params[name], name).toBeDefined()
    }
  })
})

// ---------------------------------------------------------------------------
// MemberApi, JWT Authorizer, MeFunction, MeFunctionRole (task 1.28). Requirements: 4.8, 17.1, 17.3
// ---------------------------------------------------------------------------
const memberApi = resources.MemberApi
const meFn = resources.MeFunction
const meRole = resources.MeFunctionRole
const templateSource = readFileSync(TEMPLATE_PATH, 'utf8')
const toArray = (v: unknown): string[] => (Array.isArray(v) ? v : [v]) as string[]
const meStatements: any[] = meRole.Properties.Policies.flatMap((p: any) => p.PolicyDocument.Statement)

describe('MemberApi와 JWT Authorizer', () => {
  it('ReportApi와 분리된 HTTP API이다', () => {
    expect(memberApi.Type).toBe('AWS::Serverless::HttpApi')
    expect(memberApi).not.toBe(resources.ReportApi)
    const apis = Object.entries(resources).filter(([, r]) => r.Type === 'AWS::Serverless::HttpApi').map(([id]) => id)
    expect(apis.sort()).toEqual(['MemberApi', 'ReportApi'])
  })

  it('Authorizer는 MemberApi에만 있고 ReportApi와 ReportFunction에는 없다', () => {
    for (const [id, r] of Object.entries(resources)) {
      const text = JSON.stringify(r)
      const has = /Authorizer|JwtConfiguration/.test(text)
      expect(has, id).toBe(id === 'MemberApi')
    }
    expect(resources.ReportApi.Properties.Auth).toBeUndefined()
  })

  it('기본 Authorizer가 Cognito 사용자 풀(issuer)과 앱 클라이언트(audience) 하나로 검증한다', () => {
    const auth = memberApi.Properties.Auth
    expect(auth.DefaultAuthorizer).toBe('MemberJwtAuthorizer')
    expect(Object.keys(auth.Authorizers)).toEqual(['MemberJwtAuthorizer'])
    const jwt = auth.Authorizers.MemberJwtAuthorizer
    expect(jwt.IdentitySource).toBe('$request.header.Authorization')
    expect(jwt.JwtConfiguration.issuer).toEqual({
      'Fn::Sub': 'https://cognito-idp.${AWS::Region}.amazonaws.com/${MemberUserPool}',
    })
    expect(jwt.JwtConfiguration.audience).toEqual([{ Ref: 'MemberUserPoolClient' }])
  })

  it('경로 단위로 인증을 끄는 이벤트가 없다', () => {
    expect(JSON.stringify(meFn.Properties.Events)).not.toMatch(/Auth|NONE/)
  })

  it('CORS는 기존 AllowedOrigins 파라미터를 재사용하고 와일드카드와 자격 증명이 없다', () => {
    const cors = memberApi.Properties.CorsConfiguration
    expect(cors.AllowOrigins).toEqual({ Ref: 'AllowedOrigins' })
    expect(JSON.stringify(cors)).not.toContain('*')
    expect(cors.AllowCredentials).toBeUndefined()
    expect(cors.AllowMethods.sort()).toEqual(['DELETE', 'GET', 'OPTIONS', 'POST', 'PUT'])
    expect(cors.AllowHeaders).toEqual(['authorization', 'content-type'])
    expect(cors.MaxAge).toBeGreaterThan(0)
    // 허용 출처 파라미터는 새로 만들지 않는다.
    expect(Object.keys(params).filter((n) => /Origin/i.test(n))).toEqual(['AllowedOrigins'])
  })

  it('기본 스로틀이 있고 내보내기, 대량 삭제, 계정 삭제는 더 엄격하다', () => {
    const p = memberApi.Properties
    expect(p.DefaultRouteSettings.ThrottlingRateLimit).toBeGreaterThan(0)
    expect(p.DefaultRouteSettings.ThrottlingBurstLimit).toBeGreaterThan(0)
    expect(Object.keys(p.RouteSettings).sort()).toEqual(['DELETE /me/account', 'DELETE /me/records/{kind}', 'GET /me/export'])
    for (const s of Object.values(p.RouteSettings) as any[]) {
      expect(s.ThrottlingRateLimit).toBeLessThan(p.DefaultRouteSettings.ThrottlingRateLimit)
      expect(s.ThrottlingBurstLimit).toBeLessThanOrEqual(p.DefaultRouteSettings.ThrottlingBurstLimit)
    }
  })

  it('접근 로그는 전용 로그 그룹으로 가고 IP, 본문, 실제 경로를 담지 않는다', () => {
    const log = memberApi.Properties.AccessLogSettings
    expect(log.DestinationArn).toEqual({ 'Fn::GetAtt': 'MemberApiAccessLogGroup.Arn' })
    expect(Object.keys(JSON.parse(log.Format)).sort()).toEqual(
      ['integrationLatency', 'integrationStatus', 'requestId', 'responseLength', 'routeKey', 'status'].sort(),
    )
    expect(log.Format).not.toMatch(/sourceIp|identity|requestBody|\$context\.path|userAgent|authorizer/i)
  })

  it('출력 MemberApiBaseUrl이 있고 기존 ApiBaseUrl은 그대로다', () => {
    expect(Object.keys(template.Outputs)).toEqual(['ApiBaseUrl', 'MemberApiBaseUrl'])
    expect(template.Outputs.ApiBaseUrl.Value).toEqual({
      'Fn::Sub': 'https://${ReportApi}.execute-api.${AWS::Region}.amazonaws.com',
    })
    expect(template.Outputs.MemberApiBaseUrl.Value).toEqual({
      'Fn::Sub': 'https://${MemberApi}.execute-api.${AWS::Region}.amazonaws.com',
    })
  })
})

describe('MeFunction', () => {
  const eventList = Object.values(meFn.Properties.Events) as any[]
  const routes = eventList.map((e) => `${e.Properties.Method} ${e.Properties.Path}`).sort()

  it('1단계 경로 아홉 개가 MemberApi에 연결되고 PATCH는 없다', () => {
    expect(routes).toEqual(
      [
        'DELETE /me/account',
        'DELETE /me/records/{kind}',
        'DELETE /me/records/{kind}/{id}',
        'GET /me',
        'GET /me/export',
        'GET /me/records/{kind}',
        'GET /me/records/{kind}/{id}',
        'POST /me/records/{kind}',
        'PUT /me/consent/{kind}',
      ].sort(),
    )
    for (const e of eventList) {
      expect(e.Type).toBe('HttpApi')
      expect(e.Properties.ApiId).toEqual({ Ref: 'MemberApi' })
    }
    expect(routes.join(' ')).not.toContain('PATCH')
  })

  it('ReportApi에는 MeFunction 이벤트가 없고 MemberApi에는 ReportFunction 이벤트가 없다', () => {
    expect(JSON.stringify(resources.ReportFunction.Properties.Events)).not.toContain('MemberApi')
    expect(JSON.stringify(meFn.Properties.Events)).not.toContain('ReportApi')
  })

  it('DELETE /me/account는 D-21 주석과 함께 템플릿에 있다', () => {
    const at = templateSource.indexOf('DeleteAccount:')
    expect(at).toBeGreaterThan(0)
    expect(templateSource.slice(Math.max(0, at - 400), at)).toMatch(/D-21/)
  })

  it('ReportFunction과 같은 빌드 메타데이터에 엔트리만 다르다', () => {
    const report = resources.ReportFunction
    expect(meFn.Metadata.BuildProperties.EntryPoints).toEqual(['src/handlers/me.ts'])
    expect({ ...meFn.Metadata.BuildProperties, EntryPoints: null }).toEqual({ ...report.Metadata.BuildProperties, EntryPoints: null })
    expect(meFn.Metadata.BuildMethod).toBe('esbuild')
    for (const key of ['Handler', 'Runtime', 'Architectures', 'MemorySize', 'CodeUri']) {
      if (key === 'Handler') expect(meFn.Properties.Handler).toBe('me.handler')
      else if (key === 'MemorySize') expect(meFn.Properties.MemorySize).toBe(report.Properties.MemorySize)
      else expect(meFn.Properties[key]).toEqual(report.Properties[key])
    }
  })

  it('전용 역할과 전용 로그 그룹을 쓰고 제한 시간이 API 한도(30초) 안이다', () => {
    expect(meFn.Properties.Role).toEqual({ 'Fn::GetAtt': 'MeFunctionRole.Arn' })
    expect(meFn.Properties.Policies).toBeUndefined()
    expect(meFn.Properties.LoggingConfig.LogGroup).toEqual({ Ref: 'MeFunctionLogGroup' })
    expect(meFn.Properties.Timeout).toBeLessThan(30)
  })

  it('환경 변수는 설정 이름만 정하고 보존 기간과 문구 버전 값은 파라미터에서 온다', () => {
    const vars = meFn.Properties.Environment.Variables
    expect(Object.keys(vars).sort()).toEqual(
      [
        'MEMBER_KNOWN_STORAGE_VERSIONS',
        'MEMBER_MIN_TEXT_VERSION_ANALYSIS',
        'MEMBER_MIN_TEXT_VERSION_STORAGE',
        'MEMBER_RETENTION_MONTHS_ARCHETYPE',
        'MEMBER_RETENTION_MONTHS_FORTUNE',
        'MEMBER_RETENTION_MONTHS_GOAL',
        'MEMBER_RETENTION_MONTHS_MISSION',
        'MEMBER_TABLE_NAME',
      ].sort(),
    )
    expect(vars.MEMBER_TABLE_NAME).toEqual({ Ref: 'MemberRecordsTable' })
    for (const [name, value] of Object.entries(vars)) {
      if (name === 'MEMBER_TABLE_NAME') continue
      expect(typeof (value as any).Ref, name).toBe('string')
      const param = params[(value as any).Ref]
      expect(param, name).toBeDefined()
      // 운영 기본값 없음: 비어 있으면 핸들러가 시작하지 않는다.
      expect(param.Default, name).toBe('')
      expect(new RegExp(param.AllowedPattern).test(''), name).toBe(true)
    }
  })

  it('기존 공개 파라미터 열 개의 기본값이 바뀌지 않았다', () => {
    expect(params.EnvName.Default).toBe('dev')
    expect(params.AllowedOrigins.Default).toBe('http://localhost:5173')
    expect(params.ModelId.Default).toBe('amazon.nova-lite-v1:0')
    expect(params.MaxOutputTokens.Default).toBe(2000)
    expect(params.Temperature.Default).toBe(0.4)
    expect(params.BedrockTimeoutMs.Default).toBe(22000)
    expect(params.RetryAfterSeconds.Default).toBe(15)
    expect(params.ReportReservedConcurrency.Default).toBe('')
    expect(params.BudgetLimitUsd.Default).toBe(10)
    expect(params.AlertEmail.Default).toBeUndefined()
  })
})

describe('MeFunctionRole', () => {
  const policyNames = meRole.Properties.Policies.map((p: any) => p.PolicyName)

  it('Lambda만 맡을 수 있고 관리형 정책과 이름 지정이 없다', () => {
    expect(meRole.Properties.AssumeRolePolicyDocument.Statement).toEqual([
      { Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' },
    ])
    expect(meRole.Properties.ManagedPolicyArns).toBeUndefined()
    expect(meRole.Properties.RoleName).toBeUndefined()
    expect(policyNames).toEqual(['AccessMemberRecords', 'InvokeAccountDeletion', 'WriteMeLogs'])
  })

  it('DynamoDB 일곱 개 작업만 테이블 ARN 하나에 허용한다(Scan과 인덱스 ARN 없음)', () => {
    const ddb = meStatements.filter((s) => toArray(s.Action).some((a) => a.startsWith('dynamodb:')))
    expect(ddb).toHaveLength(1)
    expect(toArray(ddb[0].Action).sort()).toEqual(
      ['BatchWriteItem', 'ConditionCheckItem', 'DeleteItem', 'GetItem', 'PutItem', 'Query', 'UpdateItem'].map((a) => `dynamodb:${a}`),
    )
    expect(ddb[0].Resource).toEqual({ 'Fn::GetAtt': 'MemberRecordsTable.Arn' })
    expect(JSON.stringify(meRole)).not.toMatch(/dynamodb:Scan|\/index\/|dynamodb:\*/)
  })

  it('lambda:InvokeFunction은 AccountDeletionFunction 하나의 ARN으로 한정된다', () => {
    const invoke = meStatements.filter((s) => toArray(s.Action).some((a) => a.startsWith('lambda:')))
    expect(invoke).toHaveLength(1)
    expect(invoke[0].Action).toBe('lambda:InvokeFunction')
    expect(invoke[0].Resource).toEqual({
      'Fn::Sub': 'arn:aws:lambda:${AWS::Region}:${AWS::AccountId}:function:arcana-${EnvName}-account-deletion',
    })
  })

  it('로그 권한은 자기 로그 그룹 하나뿐이다', () => {
    const logs = meStatements.filter((s) => toArray(s.Action).some((a) => a.startsWith('logs:')))
    expect(logs).toHaveLength(1)
    expect(toArray(logs[0].Action).sort()).toEqual(['logs:CreateLogStream', 'logs:PutLogEvents'])
    expect(logs[0].Resource).toEqual({ 'Fn::GetAtt': 'MeFunctionLogGroup.Arn' })
  })

  it('허용 작업은 위 세 묶음뿐이고 Resource 와일드카드, bedrock:, cognito-idp:가 없다', () => {
    const actions = meStatements.flatMap((s) => toArray(s.Action))
    expect(actions).toHaveLength(7 + 1 + 2)
    expect(actions.some((a) => a.startsWith('bedrock:') || a.startsWith('cognito-idp:'))).toBe(false)
    for (const s of meStatements) {
      expect(s.Effect).toBe('Allow')
      expect(JSON.stringify(s.Resource)).not.toContain('*')
    }
  })
})

describe('회원 API 쪽 로그 그룹', () => {
  it('보존 기간이 14일 이하이고 지정되어 있다', () => {
    for (const id of ['MeFunctionLogGroup', 'MemberApiAccessLogGroup']) {
      const days = resources[id].Properties.RetentionInDays
      expect(days, id).toBeGreaterThan(0)
      expect(days, id).toBeLessThanOrEqual(14)
    }
    expect(resources.MeFunctionLogGroup.Properties.LogGroupName).toEqual({ 'Fn::Sub': '/aws/lambda/arcana-${EnvName}-me' })
  })
})

describe('회원 리소스 전체', () => {
  it('회원 역할의 어떤 문장도 Resource "*"를 쓰지 않고 dynamodb:Scan이 없다', () => {
    for (const id of Object.keys(resources).filter((k) => resources[k].Type === 'AWS::IAM::Role' && k !== 'ReportFunctionRole')) {
      const text = JSON.stringify(resources[id])
      expect(text, id).not.toMatch(/"Resource":"\*"/)
      expect(text, id).not.toContain('dynamodb:Scan')
      expect(text, id).not.toContain('bedrock:')
    }
  })

  it('템플릿에 회원 쪽 보존 기간 운영 값(숫자)이 없다', () => {
    for (const name of Object.keys(params).filter((n) => /^MemberRetention|^MemberMinText|^MemberKnown/.test(n))) {
      expect(params[name].Default, name).toBe('')
    }
  })
})

// ---------------------------------------------------------------------------
// AccountDeletionFunction, 역할, EventBridge 규칙, 경보 (task 1.29). Requirements: 14.6, 14.12, 4.8
// ---------------------------------------------------------------------------
const delFn = resources.AccountDeletionFunction
const delRole = resources.AccountDeletionFunctionRole
const delStatements: any[] = delRole.Properties.Policies.flatMap((p: any) => p.PolicyDocument.Statement)

describe('AccountDeletionFunction', () => {
  it('MeFunctionRole의 호출 ARN과 일치하는 함수 이름을 쓴다', () => {
    expect(delFn.Properties.FunctionName).toEqual({ 'Fn::Sub': 'arcana-${EnvName}-account-deletion' })
    expect(delFn.Properties.Handler).toBe('accountDeletion.handler')
    expect(delFn.Properties.Role).toEqual({ 'Fn::GetAtt': 'AccountDeletionFunctionRole.Arn' })
    expect(delFn.Properties.Policies).toBeUndefined()
    expect(delFn.Properties.Events).toBeUndefined()
    expect(delFn.Properties.LoggingConfig.LogGroup).toEqual({ Ref: 'AccountDeletionFunctionLogGroup' })
  })

  it('ReportFunction과 같은 빌드 메타데이터에 엔트리만 다르다', () => {
    const report = resources.ReportFunction
    expect(delFn.Metadata.BuildMethod).toBe('esbuild')
    expect(delFn.Metadata.BuildProperties.EntryPoints).toEqual(['src/handlers/accountDeletion.ts'])
    expect({ ...delFn.Metadata.BuildProperties, EntryPoints: null }).toEqual({ ...report.Metadata.BuildProperties, EntryPoints: null })
    expect(delFn.Properties.Runtime).toBe(report.Properties.Runtime)
    expect(delFn.Properties.CodeUri).toBe(report.Properties.CodeUri)
  })

  it('예약 동시성을 설정하지 않는다', () => {
    expect(delFn.Properties.ReservedConcurrentExecutions).toBeUndefined()
  })

  it('환경 변수 이름이 핸들러의 요구와 같고 수치는 빈 기본값의 파라미터에서 온다', () => {
    const vars = delFn.Properties.Environment.Variables
    expect(Object.keys(vars).sort()).toEqual(
      [
        'COGNITO_USER_POOL_ID',
        'DELETION_BACKOFF_BASE_MS',
        'DELETION_BACKOFF_CAP_MS',
        'DELETION_LEASE_MS',
        'DELETION_MAX_CONSECUTIVE_FAILURES',
        'DELETION_PAGE_SIZE',
        'DELETION_RUN_BUDGET_MS',
        'DELETION_SLICE_MS',
        'MEMBER_TABLE_NAME',
        'TOKEN_MAX_VALIDITY_MS',
        'TOMB_MARGIN_MS',
      ].sort(),
    )
    expect(vars.MEMBER_TABLE_NAME).toEqual({ Ref: 'MemberRecordsTable' })
    expect(vars.COGNITO_USER_POOL_ID).toEqual({ Ref: 'MemberUserPool' })
    for (const [name, value] of Object.entries(vars)) {
      if (name === 'MEMBER_TABLE_NAME' || name === 'COGNITO_USER_POOL_ID') continue
      const param = params[(value as any).Ref]
      expect(param, name).toBeDefined()
      expect(param.Default, name).toBe('')
      expect(new RegExp(param.AllowedPattern).test(''), name).toBe(true)
    }
  })
})

describe('AccountDeletionFunctionRole', () => {
  it('Lambda만 맡을 수 있고 관리형 정책과 이름 지정이 없다', () => {
    expect(delRole.Properties.AssumeRolePolicyDocument.Statement).toEqual([
      { Effect: 'Allow', Principal: { Service: 'lambda.amazonaws.com' }, Action: 'sts:AssumeRole' },
    ])
    expect(delRole.Properties.ManagedPolicyArns).toBeUndefined()
    expect(delRole.Properties.RoleName).toBeUndefined()
  })

  it('DynamoDB 일곱 개 작업만 테이블 ARN 하나에 허용한다', () => {
    const ddb = delStatements.filter((s) => toArray(s.Action).some((a) => a.startsWith('dynamodb:')))
    expect(ddb).toHaveLength(1)
    expect(toArray(ddb[0].Action).sort()).toEqual(
      ['BatchWriteItem', 'ConditionCheckItem', 'DeleteItem', 'GetItem', 'PutItem', 'Query', 'UpdateItem'].map((a) => `dynamodb:${a}`),
    )
    expect(ddb[0].Resource).toEqual({ 'Fn::GetAtt': 'MemberRecordsTable.Arn' })
    expect(JSON.stringify(delRole)).not.toMatch(/dynamodb:Scan|\/index\/|dynamodb:\*/)
  })

  it('cognito-idp: 작업은 AdminDeleteUser 하나이고 사용자 풀 하나에 한정된다', () => {
    const cognito = delStatements.filter((s) => toArray(s.Action).some((a) => a.startsWith('cognito-idp:')))
    expect(cognito).toHaveLength(1)
    expect(cognito[0].Action).toBe('cognito-idp:AdminDeleteUser')
    expect(cognito[0].Resource).toEqual({ 'Fn::GetAtt': 'MemberUserPool.Arn' })
  })

  it('로그 권한은 자기 로그 그룹 하나뿐이다', () => {
    const logs = delStatements.filter((s) => toArray(s.Action).some((a) => a.startsWith('logs:')))
    expect(logs).toHaveLength(1)
    expect(toArray(logs[0].Action).sort()).toEqual(['logs:CreateLogStream', 'logs:PutLogEvents'])
    expect(logs[0].Resource).toEqual({ 'Fn::GetAtt': 'AccountDeletionFunctionLogGroup.Arn' })
  })

  it('허용 작업은 7 + 1 + 2개뿐이고 Resource 와일드카드, bedrock:, lambda:가 없다', () => {
    const actions = delStatements.flatMap((s) => toArray(s.Action))
    expect(actions).toHaveLength(7 + 1 + 2)
    expect(actions.some((a) => a.startsWith('bedrock:') || a.startsWith('lambda:'))).toBe(false)
    for (const s of delStatements) {
      expect(s.Effect).toBe('Allow')
      expect(JSON.stringify(s.Resource)).not.toContain('*')
    }
  })

  it('로그 그룹 보존이 14일 이하다', () => {
    const days = resources.AccountDeletionFunctionLogGroup.Properties.RetentionInDays
    expect(days).toBeGreaterThan(0)
    expect(days).toBeLessThanOrEqual(14)
  })
})

describe('삭제 스위퍼 EventBridge 규칙', () => {
  const rules = Object.entries(resources).filter(([, r]) => r?.Type === 'AWS::Events::Rule')

  it('규칙은 하나이고 1시간 주기로 AccountDeletionFunction만 호출한다', () => {
    expect(rules.map(([id]) => id)).toEqual(['AccountDeletionSweepRule'])
    const rule = resources.AccountDeletionSweepRule.Properties
    expect(rule.ScheduleExpression).toBe('rate(1 hour)')
    expect(rule.State).toBe('ENABLED')
    expect(rule.Targets).toHaveLength(1)
    expect(rule.Targets[0].Arn).toEqual({ 'Fn::GetAtt': 'AccountDeletionFunction.Arn' })
  })

  it('EventBridge가 이 규칙으로만 함수를 호출할 수 있다', () => {
    const p = resources.AccountDeletionSweepPermission.Properties
    expect(p.Principal).toBe('events.amazonaws.com')
    expect(p.Action).toBe('lambda:InvokeFunction')
    expect(p.FunctionName).toEqual({ Ref: 'AccountDeletionFunction' })
    expect(p.SourceArn).toEqual({ 'Fn::GetAtt': 'AccountDeletionSweepRule.Arn' })
  })
})

describe('회원 쪽 경보', () => {
  const alarmOf = (id: string) => resources[id].Properties

  it('기존 AlertTopic을 재사용한다', () => {
    for (const id of ['AccountDeletionFailureAlarm', 'MemberApi5xxAlarm', 'MeFunctionErrorsAlarm']) {
      expect(alarmOf(id).AlarmActions, id).toEqual([{ Ref: 'AlertTopic' }])
    }
  })

  it('삭제 반복 실패 경보는 1시간 주기 3회 연속 오류일 때 울린다', () => {
    const a = alarmOf('AccountDeletionFailureAlarm')
    expect(a.MetricName).toBe('Errors')
    expect(a.Dimensions).toEqual([{ Name: 'FunctionName', Value: { Ref: 'AccountDeletionFunction' } }])
    expect(a.Period).toBe(3600)
    expect(a.EvaluationPeriods).toBe(3)
    expect(a.DatapointsToAlarm).toBe(3)
    expect(a.Threshold).toBe(1)
  })

  it('회원 API 5xx 경보는 MemberApi를, 회원 Lambda 오류 경보는 MeFunction을 본다', () => {
    const api = alarmOf('MemberApi5xxAlarm')
    expect(api.MetricName).toBe('5xx')
    expect(api.Dimensions[0]).toEqual({ Name: 'ApiId', Value: { Ref: 'MemberApi' } })
    const me = alarmOf('MeFunctionErrorsAlarm')
    expect(me.MetricName).toBe('Errors')
    expect(me.Dimensions).toEqual([{ Name: 'FunctionName', Value: { Ref: 'MeFunction' } }])
  })

  it('경보 이름에 환경 접두사를 쓰고 기존 경보 3개는 그대로다', () => {
    expect(alarmOf('LambdaErrorsAlarm').AlarmName).toEqual({ 'Fn::Sub': 'arcana-${EnvName}-report-lambda-errors' })
    expect(alarmOf('Api5xxAlarm').Dimensions[0].Value).toEqual({ Ref: 'ReportApi' })
    expect(alarmOf('BedrockThrottlesAlarm').Namespace).toBe('Arcana/Report')
  })
})
