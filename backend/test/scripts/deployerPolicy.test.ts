import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const policyText = readFileSync(join(BACKEND_DIR, 'iam', 'deployer-verify-policy.json'), 'utf8')
const policy = JSON.parse(policyText) as {
  Version: string
  Statement: { Sid: string; Effect: string; Action: string | string[]; Resource: string | string[] }[]
}
const designText = readFileSync(join(BACKEND_DIR, '..', '.kiro', 'specs', 'arcana-aws-backend', 'design.md'), 'utf8')

const MODEL_ARN = 'arn:aws:bedrock:us-east-1::foundation-model/<MODEL_ID>'
const byAction = (action: string) => policy.Statement.filter((s) => [s.Action].flat().includes(action))

describe('배포 주체 검증 권한 정책 (backend/iam/deployer-verify-policy.json)', () => {
  it('허용 작업은 GetFoundationModel, GetFoundationModelAvailability, InvokeModel 세 개뿐이다', () => {
    expect(policy.Version).toBe('2012-10-17')
    const actions = policy.Statement.flatMap((s) => [s.Action].flat()).sort()
    expect(actions).toEqual(['bedrock:GetFoundationModel', 'bedrock:GetFoundationModelAvailability', 'bedrock:InvokeModel'])
    for (const s of policy.Statement) expect(s.Effect).toBe('Allow')
  })

  it('GetFoundationModel과 InvokeModel은 us-east-1 Foundation Model ARN 하나로 제한한다', () => {
    for (const action of ['bedrock:GetFoundationModel', 'bedrock:InvokeModel']) {
      const statements = byAction(action)
      expect(statements, action).toHaveLength(1)
      expect(statements[0].Resource, action).toBe(MODEL_ARN)
    }
  })

  it('GetFoundationModelAvailability만 리소스 수준 권한이 없어 Resource가 *이다', () => {
    const statements = byAction('bedrock:GetFoundationModelAvailability')
    expect(statements).toHaveLength(1)
    expect(statements[0].Resource).toBe('*')
    // 다른 어떤 문장도 와일드카드 리소스를 쓰지 않는다.
    const wildcard = policy.Statement.filter((s) => [s.Resource].flat().some((r) => r.includes('*')))
    expect(wildcard.map((s) => s.Sid)).toEqual([statements[0].Sid])
  })

  it('광범위한 권한, 추론 프로필, 다른 리전, 다른 서비스 권한이 없다', () => {
    expect(policyText).not.toContain('bedrock:*')
    expect(policyText).not.toMatch(/inference-profile|application-inference|ListFoundationModels/)
    expect(policyText).not.toMatch(/ap-northeast-2|us-west|eu-/)
    expect(policyText).not.toMatch(/"(?:cloudformation|s3|lambda|iam|sts|logs|apigateway|dynamodb|sns|budgets|cloudwatch):/i)
    expect(policyText).not.toMatch(/Principal|NotAction|NotResource|Condition/)
  })

  it('design.md가 같은 권한 표와 Lambda 실행 역할과의 구분을 문서화한다', () => {
    expect(designText).toContain('배포 주체(Deploy Principal)의 Model_Verification 권한')
    for (const text of ['bedrock:GetFoundationModel', 'bedrock:GetFoundationModelAvailability', 'bedrock:InvokeModel', '리소스 수준 권한 미지원']) {
      expect(designText).toContain(text)
    }
    expect(designText).toContain('Lambda 실행 역할에는 `GetFoundationModel`, `GetFoundationModelAvailability`를 주지 않는다')
  })
})
