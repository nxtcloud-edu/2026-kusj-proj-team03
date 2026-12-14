/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 게스트 정책: 공개 리소스(ReportApi, ReportFunction, ReportFunctionRole)에 회원 요소가 없고,
 * 정책과 설정이 기존과 같음을 확인한다.
 *
 * Requirements: 17.11, 17.3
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
  ] as never,
})

const PUBLIC_IDS = ['ReportApi', 'ReportFunction', 'ReportFunctionRole'] as const
const resources: Record<string, any> = template.Resources
const serialized = (id: string) => JSON.stringify(resources[id])

describe('공개 리소스에는 회원 요소가 없다', () => {
  it.each(PUBLIC_IDS)('%s는 존재한다', (id) => {
    expect(resources[id]).toBeDefined()
  })

  it.each(PUBLIC_IDS)('%s에 DynamoDB, Cognito, Authorizer 참조가 없다', (id) => {
    const text = serialized(id)
    expect(text).not.toContain('AWS::DynamoDB')
    expect(text).not.toContain('AWS::Cognito')
    expect(text).not.toContain('dynamodb:')
    expect(text).not.toContain('cognito-idp:')
    expect(text).not.toMatch(/authorizer/i)
    expect(text).not.toMatch(/\bAuth\b/)
  })

  it.each(PUBLIC_IDS)('%s는 회원 리소스를 참조하지 않는다', (id) => {
    const text = serialized(id)
    for (const otherId of Object.keys(resources)) {
      if ((PUBLIC_IDS as readonly string[]).includes(otherId)) continue
      const type: string = resources[otherId].Type
      if (/^AWS::(DynamoDB|Cognito)::/.test(type)) {
        expect(text).not.toContain(otherId)
      }
    }
  })
})

describe('공개 ReportApi 설정은 기존과 같다', () => {
  const api = resources.ReportApi.Properties

  it('Auth, 기본 Authorizer가 없다', () => {
    expect(api.Auth).toBeUndefined()
    expect(api.DefaultAuthorizer).toBeUndefined()
  })

  it('CORS는 POST와 OPTIONS, content-type만 허용한다', () => {
    expect(api.CorsConfiguration).toEqual({
      AllowOrigins: { Ref: 'AllowedOrigins' },
      AllowMethods: ['POST', 'OPTIONS'],
      AllowHeaders: ['content-type'],
      ExposeHeaders: ['retry-after'],
      MaxAge: 600,
    })
  })

  it('조절 한도가 기존과 같다', () => {
    expect(api.DefaultRouteSettings).toEqual({ ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 })
    expect(api.RouteSettings).toEqual({
      'POST /report': { ThrottlingRateLimit: 0.5, ThrottlingBurstLimit: 2 },
    })
  })
})

describe('공개 ReportFunction 설정은 기존과 같다', () => {
  const fn = resources.ReportFunction.Properties

  it('이벤트는 인증 없는 POST /report 하나뿐이다', () => {
    expect(fn.Events).toEqual({
      PostReport: {
        Type: 'HttpApi',
        Properties: { ApiId: { Ref: 'ReportApi' }, Path: '/report', Method: 'POST' },
      },
    })
  })

  it('환경 변수는 기존 다섯 개뿐이다', () => {
    expect(fn.Environment.Variables).toEqual({
      MODEL_ID: { Ref: 'ModelId' },
      MAX_OUTPUT_TOKENS: { Ref: 'MaxOutputTokens' },
      TEMPERATURE: { Ref: 'Temperature' },
      BEDROCK_TIMEOUT_MS: { Ref: 'BedrockTimeoutMs' },
      RETRY_AFTER_SECONDS: { Ref: 'RetryAfterSeconds' },
    })
  })

  it('역할, 런타임, 제한값이 기존과 같다', () => {
    expect(fn.Role).toEqual({ 'Fn::GetAtt': 'ReportFunctionRole.Arn' })
    expect(fn.Handler).toBe('report.handler')
    expect(fn.Runtime).toBe('nodejs24.x')
    expect(fn.MemorySize).toBe(512)
    expect(fn.Timeout).toBe(27)
    expect(fn.Policies).toBeUndefined()
    expect(resources.ReportFunction.Metadata.BuildProperties.EntryPoints).toEqual(['src/handlers/report.ts'])
  })
})

describe('공개 ReportFunctionRole 정책은 기존과 같다', () => {
  const role = resources.ReportFunctionRole.Properties

  it('관리형 정책을 붙이지 않고 인라인 정책 두 개만 가진다', () => {
    expect(role.ManagedPolicyArns).toBeUndefined()
    expect(role.Policies.map((p: any) => p.PolicyName)).toEqual(['InvokeFoundationModel', 'WriteReportLogs'])
  })

  it('허용 작업은 bedrock:InvokeModel, logs:CreateLogStream, logs:PutLogEvents뿐이다', () => {
    const statements = role.Policies.flatMap((p: any) => p.PolicyDocument.Statement)
    expect(statements).toEqual([
      {
        Effect: 'Allow',
        Action: 'bedrock:InvokeModel',
        Resource: { 'Fn::Sub': 'arn:aws:bedrock:us-east-1::foundation-model/${ModelId}' },
      },
      {
        Effect: 'Allow',
        Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
        Resource: { 'Fn::GetAtt': 'ReportFunctionLogGroup.Arn' },
      },
    ])
  })
})
