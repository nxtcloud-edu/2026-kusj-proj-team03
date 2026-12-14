import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'

/**
 * 공개 `POST /report` 회귀 묶음 (task 5.3, 요구사항 17.1~17.11, 2.11).
 * 회원 기능을 더한 뒤에도 공개 경로의 계약 테스트가 그대로 있고, 공개 리소스의 핵심 설정이 같음을 확인한다.
 * 이 파일이 가리키는 테스트 파일들은 `npm run test` 전체 실행에서 함께 돈다. 개별 통과는 각 파일이 판정한다.
 * 공개 리소스의 템플릿 diff가 추가뿐인지는 사람이 `git diff -- backend/template.yaml`로 확인한다.
 */

const BACKEND = join(dirname(fileURLToPath(import.meta.url)), '..')
const ROOT = join(BACKEND, '..')

const PUBLIC_BACKEND_TESTS = [
  'test/guestPolicy.test.ts',
  'test/dependencyDirection.test.ts',
  'test/template.test.ts',
  'test/template.property.test.ts',
  'test/sharedPurity.test.ts',
  'test/pipeline/prompt.property.test.ts',
  'test/pipeline/prompt.test.ts',
  'test/scripts/verifyBuild.test.ts',
  'test/scripts/deploy.test.ts',
]
const PUBLIC_FRONTEND_TESTS = ['src/test/reportClient.test.ts', 'src/test/sharedParity.test.ts', 'src/test/sharedImport.test.ts']

describe('공개 회귀 모음', () => {
  it.each(PUBLIC_BACKEND_TESTS)('백엔드 %s 가 있다', (file) => {
    expect(existsSync(join(BACKEND, file)), file).toBe(true)
  })
  it.each(PUBLIC_FRONTEND_TESTS)('프런트엔드 %s 가 있다', (file) => {
    expect(existsSync(join(ROOT, file)), file).toBe(true)
  })
  it('createHandler 계약 테스트가 있다', () => {
    const candidates = ['test/handlers/createHandler.test.ts', 'test/createHandler.test.ts']
    expect(candidates.some((f) => existsSync(join(BACKEND, f)))).toBe(true)
  })
})

const tag = (name: string, key: string) => ({ tag: `!${name}`, resolve: (v: string) => ({ [key]: v }) })
const seq = (name: string, key: string) => ({ tag: `!${name}`, collection: 'seq' as const, resolve: (s: { toJSON(): unknown }) => ({ [key]: s.toJSON() }) })
const template = parse(readFileSync(join(BACKEND, 'template.yaml'), 'utf8'), {
  customTags: [tag('Ref', 'Ref'), tag('Sub', 'Fn::Sub'), tag('GetAtt', 'Fn::GetAtt'), seq('Sub', 'Fn::Sub'), seq('GetAtt', 'Fn::GetAtt'), seq('Join', 'Fn::Join'), seq('If', 'Fn::If'), tag('Condition', 'Condition'), seq('Select', 'Fn::Select'), seq('Equals', 'Fn::Equals'), seq('Not', 'Fn::Not'), seq('Split', 'Fn::Split')],
}) as { Resources: Record<string, { Type: string; Properties: Record<string, unknown> }> }
const R = template.Resources

describe('공개 리소스의 논리 ID와 핵심 설정', () => {
  it.each(['ReportApi', 'ReportFunction', 'ReportFunctionRole', 'ReportFunctionLogGroup'])('%s 가 그대로 있다', (id) => {
    expect(R[id], id).toBeDefined()
  })

  it('ReportFunction은 POST /report 이벤트 하나만 ReportApi에 연결한다', () => {
    const events = Object.values(R.ReportFunction.Properties.Events as Record<string, unknown>) as Array<{ Properties: Record<string, unknown> }>
    expect(events).toHaveLength(1)
    expect(events[0].Properties).toMatchObject({ ApiId: { Ref: 'ReportApi' }, Path: '/report', Method: 'POST' })
  })

  it('ReportApi에는 인증기와 회원 경로가 없다(게스트 접근 유지)', () => {
    const text = JSON.stringify(R.ReportApi)
    expect(text).not.toMatch(/Auth|JWT|Authorizer/)
    expect(text).not.toContain('/me')
    expect((R.ReportApi.Properties.CorsConfiguration as { AllowMethods: string[] }).AllowMethods).toEqual(['POST', 'OPTIONS'])
  })

  it('ReportFunction과 그 역할은 회원 리소스를 참조하지 않는다', () => {
    for (const id of ['ReportFunction', 'ReportFunctionRole', 'ReportApi']) {
      const text = JSON.stringify(R[id])
      expect(text, id).not.toMatch(/Member|dynamodb|cognito/i)
    }
  })

  it('ReportFunction의 핸들러와 환경 변수 이름이 그대로다', () => {
    expect(R.ReportFunction.Properties.Handler).toBe('report.handler')
    expect(Object.keys((R.ReportFunction.Properties.Environment as { Variables: Record<string, unknown> }).Variables).sort()).toEqual(
      ['BEDROCK_TIMEOUT_MS', 'MAX_OUTPUT_TOKENS', 'MODEL_ID', 'RETRY_AFTER_SECONDS', 'TEMPERATURE'],
    )
  })

  it('공개 경보 3개가 그대로 있다', () => {
    for (const id of ['LambdaErrorsAlarm', 'Api5xxAlarm', 'BedrockThrottlesAlarm']) expect(R[id]?.Type, id).toBe('AWS::CloudWatch::Alarm')
  })
})
