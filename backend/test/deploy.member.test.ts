import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { deploy, selectBuildSpecs } from '../scripts/deploy'
import type { DeployDeps } from '../scripts/deploy'
import type { EvidenceStore } from '../scripts/lib/deployPlan'
import { ME_BUILD_SPEC, REPORT_BUILD_SPEC } from '../scripts/verifyBuild'

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const templateText = readFileSync(join(BACKEND_DIR, 'template.yaml'), 'utf8')
const samconfigText = readFileSync(join(BACKEND_DIR, 'samconfig.toml'), 'utf8')

// Resources 끝(Outputs 앞)에 아직 템플릿에 없는 함수 리소스를 끼워 "회원 함수가 더 생긴 경우"를 흉내 낸다.
const withDeletionFunction = templateText.replace(/^Outputs:/m, '  AccountDeletionFunction:\n    Type: AWS::Serverless::Function\n\nOutputs:')

function harness(options: { template?: string; failing?: string[] } = {}) {
  const calls: string[] = []
  const verified: string[] = []
  const store: EvidenceStore = { read: () => null, write: () => undefined, remove: () => undefined }
  const deps: DeployDeps = {
    backendDir: BACKEND_DIR,
    env: {
      ARCANA_ALERT_EMAIL: 'team@example.com',
      ARCANA_ALLOWED_ORIGINS: 'http://localhost:5173',
      AWS_REGION: 'us-east-1',
    },
    readText: (relativePath) =>
      relativePath === 'template.yaml' ? (options.template ?? templateText) : relativePath === 'samconfig.toml' ? samconfigText : null,
    getBranch: () => 'feature/taro',
    fileExists: () => true,
    commandExists: () => true,
    awsRunner: async () => {
      calls.push('aws')
      throw new Error('unexpected aws call')
    },
    runSam: async (args) => {
      calls.push(`sam:${args[0]}`)
      return { ok: true }
    },
    verifyBuild: async (spec) => {
      calls.push(`verifyBuild:${spec.logicalId}`)
      verified.push(spec.logicalId)
      return { ok: !(options.failing ?? []).includes(spec.logicalId) }
    },
    createPorts: () => {
      calls.push('ports')
      throw new Error('unexpected ports')
    },
    store,
    now: () => Date.parse('2026-03-01T12:00:00.000Z'),
    newRunId: () => '3f2b8c1e-5d4a-4b7e-9c1d-0a1b2c3d4e5f',
  }
  return { calls, verified, run: () => deploy({ skipSmoke: false }, deps) }
}

describe('selectBuildSpecs', () => {
  it('현재 템플릿에서는 ReportFunction과 MeFunction 명세를 순서대로 돌려준다', () => {
    expect(selectBuildSpecs(templateText)).toEqual([REPORT_BUILD_SPEC, ME_BUILD_SPEC])
  })

  it('템플릿에 리소스가 있는 회원 함수만 ReportFunction 뒤에 붙인다', () => {
    expect(selectBuildSpecs(withDeletionFunction).map((s) => s.logicalId)).toEqual(['ReportFunction', 'MeFunction', 'AccountDeletionFunction'])
  })
})

describe('deploy: 함수별 빌드 검증', () => {
  it('현재 템플릿: ReportFunction과 MeFunction을 한 번씩 검증한다', async () => {
    const h = harness({ failing: ['ReportFunction'] })
    const result = await h.run()
    expect(h.verified).toEqual(['ReportFunction', 'MeFunction'])
    expect(result.failedStep).toBe('verify-build')
    expect(result.exitCode).toBe(1)
    expect(result.failureCodes).toEqual(['BUILD_VERIFICATION_FAILED'])
    expect(result.messages).toContain('빌드 산출물 검증 실패: ReportFunction')
    expect(h.calls).toEqual(['sam:validate', 'sam:build', 'verifyBuild:ReportFunction', 'verifyBuild:MeFunction'])
    expect(result.deployAttempted).toBe(false)
  })

  it('회원 함수가 템플릿에 있으면 순서대로 검증하고 실패한 함수를 알린다', async () => {
    const h = harness({ failing: ['MeFunction'] })
    const result = await h.run()
    expect(h.verified).toEqual(['ReportFunction', 'MeFunction'])
    expect(result.failedStep).toBe('verify-build')
    expect(result.messages).toContain('빌드 산출물 검증 실패: MeFunction')
    expect(result.messages).not.toContain('빌드 산출물 검증 실패: ReportFunction')
    expect(h.calls).not.toContain('aws')
    expect(h.calls).not.toContain('ports')
    expect(h.calls).not.toContain('sam:deploy')
  })
})
