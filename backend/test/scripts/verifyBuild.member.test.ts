import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  ACCOUNT_DELETION_BUILD_SPEC,
  BUILD_DIR_RELATIVE,
  BUILD_SPECS,
  BUNDLE_FILE,
  ME_BUILD_SPEC,
  REPORT_BUILD_SPEC,
  analyzeBundle,
  buildDirRelative,
  buildRuntimeCases,
  createNodeVerifyBuildDeps,
  evaluateArtifactFiles,
  evaluateBundleAnalysis,
  verifyBuild,
} from '../../scripts/verifyBuild'
import type { BuildSpec, Finding } from '../../scripts/verifyBuild'


const errorCodes = (findings: Finding[]) => findings.filter((f) => f.severity === 'error').map((f) => f.code)

const handlerExport = 'export const handler = async () => ({})\n'
const bedrockBundle = `class BedrockRuntimeClient {}\nclass ConverseCommand {}\n${handlerExport}`
const dynamoSdk = `// node_modules/@aws-sdk/client-dynamodb/dist-es/DynamoDBClient.js\nclass DynamoDBClient {}\n`
const dynamoBundle = `${dynamoSdk}${handlerExport}`
const cognitoBundle = `// node_modules/@aws-sdk/client-cognito-identity-provider/dist-es/CognitoIdentityProviderClient.js\nclass CognitoIdentityProviderClient {}\n`

describe('ReportFunction 명세는 기존 값 그대로다', () => {
  it('파일, 디렉터리, SDK 마커, 동작 비교 입력', () => {
    expect(REPORT_BUILD_SPEC).toEqual({
      logicalId: 'ReportFunction',
      bundleFile: 'report.mjs',
      requiredSdkMarkers: ['bedrock'],
      runtimeBehaviorInput: { kind: 'report-validation' },
    })
    expect(BUNDLE_FILE).toBe('report.mjs')
    expect(BUILD_DIR_RELATIVE).toBe('.aws-sam/build/ReportFunction')
    expect(buildDirRelative('MeFunction')).toBe('.aws-sam/build/MeFunction')
  })

  it('함수 논리 ID와 번들 파일이 명세마다 겹치지 않는다', () => {
    expect(new Set(BUILD_SPECS.map((s) => s.logicalId)).size).toBe(BUILD_SPECS.length)
    expect(new Set(BUILD_SPECS.map((s) => s.bundleFile)).size).toBe(BUILD_SPECS.length)
  })

  it('Bedrock SDK 검사는 ReportFunction과 MemberReportFunction에만 적용된다', () => {
    const withBedrock = BUILD_SPECS.filter((s) => s.requiredSdkMarkers.includes('bedrock')).map((s) => s.logicalId)
    expect(withBedrock).toEqual(['ReportFunction', 'MemberReportFunction'])
    expect(ME_BUILD_SPEC.requiredSdkMarkers).toEqual(['dynamodb'])
    expect(ACCOUNT_DELETION_BUILD_SPEC.requiredSdkMarkers).toEqual(['dynamodb', 'cognito'])
  })
})

describe('evaluateArtifactFiles 번들 파일 이름', () => {
  it('명세의 번들 파일을 기준으로 판정한다', () => {
    expect(evaluateArtifactFiles(['me.mjs'], 'me.mjs')).toEqual([])
    expect(errorCodes(evaluateArtifactFiles(['report.mjs'], 'me.mjs'))).toEqual(['BUNDLE_MISSING'])
    expect(errorCodes(evaluateArtifactFiles(['me.mjs', 'me.js'], 'me.mjs'))).toEqual(['LEGACY_BUNDLE_PRESENT'])
  })
})

describe('evaluateBundleAnalysis SDK 마커', () => {
  const analyze = (source: string, spec: BuildSpec) => evaluateBundleAnalysis(analyzeBundle(source), spec.requiredSdkMarkers)

  it('MeFunction은 DynamoDB SDK가 있으면 Bedrock SDK 없이 통과한다', () => {
    expect(errorCodes(analyze(dynamoBundle, ME_BUILD_SPEC))).toEqual([])
  })

  it('MeFunction에 DynamoDB SDK가 없으면 SDK_NOT_BUNDLED', () => {
    expect(errorCodes(analyze(handlerExport, ME_BUILD_SPEC))).toEqual(['SDK_NOT_BUNDLED'])
    // Bedrock SDK만 있어도 DynamoDB 요구는 채워지지 않는다.
    expect(errorCodes(analyze(bedrockBundle, ME_BUILD_SPEC))).toEqual(['SDK_NOT_BUNDLED'])
  })

  it('AccountDeletionFunction은 DynamoDB와 Cognito가 모두 있어야 한다', () => {
    expect(errorCodes(analyze(dynamoBundle + cognitoBundle, ACCOUNT_DELETION_BUILD_SPEC))).toEqual([])
    expect(errorCodes(analyze(dynamoBundle, ACCOUNT_DELETION_BUILD_SPEC))).toEqual(['SDK_NOT_BUNDLED'])
    expect(errorCodes(analyze(cognitoBundle + handlerExport, ACCOUNT_DELETION_BUILD_SPEC))).toEqual(['SDK_NOT_BUNDLED'])
  })

  it('외부 SDK import는 모든 명세에서 거부한다', () => {
    const external = `import { DynamoDBClient } from '@aws-sdk/client-dynamodb'\n${handlerExport}`
    expect(errorCodes(analyze(external, ME_BUILD_SPEC))).toContain('SDK_EXTERNAL_IMPORT')
  })

  it('명세를 주지 않으면 Bedrock을 요구한다(기존 동작)', () => {
    expect(errorCodes(evaluateBundleAnalysis(analyzeBundle(dynamoBundle)))).toEqual(['SDK_NOT_BUNDLED'])
    expect(errorCodes(evaluateBundleAnalysis(analyzeBundle(bedrockBundle)))).toEqual([])
  })
})

describe('buildRuntimeCases', () => {
  it('기본값은 기존 검증 실패 입력 4개다', () => {
    expect(buildRuntimeCases()).toHaveLength(4)
  })

  it('인증 정보 없는 요청 명세는 Authorization이 없는 이벤트 하나다', () => {
    const cases = buildRuntimeCases(ME_BUILD_SPEC.runtimeBehaviorInput)
    expect(cases).toHaveLength(1)
    const event = cases[0].input as { headers: Record<string, string>; requestContext: Record<string, unknown> }
    expect(event.headers).toEqual({})
    expect(event.requestContext).not.toHaveProperty('authorizer')
  })
})

describe('verifyBuild 함수별 명세 (실제 Node 하위 프로세스, AWS 호출 없음)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'verify-build-member-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const writeBundle = (name: string, file: string, source: string) => {
    const buildDir = join(dir, name)
    mkdirSync(buildDir, { recursive: true })
    writeFileSync(join(buildDir, file), source)
    return buildDir
  }
  const run = (buildDir: string, spec: BuildSpec) =>
    // 템플릿에 Model_Config가 없어도 Bedrock을 쓰지 않는 함수는 통과해야 하므로 빈 템플릿을 준다.
    verifyBuild({ buildDir, templateText: 'Parameters: {}', spec }, createNodeVerifyBuildDeps())

  const rejecting = (status: number, code: string) =>
    `${dynamoSdk}export const handler = async (event) => ({ statusCode: ${status}, body: JSON.stringify({ error: { code: '${code}' } }) })\n`

  it('인증 정보 없는 요청을 401 UNAUTHORIZED로 거부하면 통과한다', async () => {
    const buildDir = writeBundle('me-ok', 'me.mjs', rejecting(401, 'UNAUTHORIZED'))
    const result = await run(buildDir, ME_BUILD_SPEC)
    expect(result.failures).toEqual([])
    expect(result.ok).toBe(true)
    expect(result.checks.map((c) => c.status)).toEqual(['passed', 'passed', 'passed', 'passed', 'passed'])
  })

  it('요청을 통과시키면 BEHAVIOR_MISMATCH', async () => {
    const buildDir = writeBundle('me-open', 'me.mjs', rejecting(200, 'OK'))
    const result = await run(buildDir, ME_BUILD_SPEC)
    expect(result.failures.map((f) => f.code)).toEqual(['BEHAVIOR_MISMATCH'])
  })

  it('핸들러가 예외를 던지면 BEHAVIOR_MISMATCH', async () => {
    const buildDir = writeBundle(
      'me-throws',
      'me.mjs',
      `${dynamoSdk}export const handler = async () => { throw new Error('x') }\n`,
    )
    const result = await run(buildDir, ME_BUILD_SPEC)
    expect(result.failures.map((f) => f.code)).toEqual(['BEHAVIOR_MISMATCH'])
  })

  it('DynamoDB SDK가 없으면 정적 검사에서 실패한다', async () => {
    const buildDir = writeBundle(
      'me-nosdk',
      'me.mjs',
      `export const handler = async () => ({ statusCode: 401, body: JSON.stringify({ error: { code: 'UNAUTHORIZED' } }) })\n`,
    )
    const result = await run(buildDir, ME_BUILD_SPEC)
    expect(result.failures.map((f) => f.code)).toEqual(['SDK_NOT_BUNDLED'])
  })

  it('다른 함수의 번들 파일 이름이면 BUNDLE_MISSING', async () => {
    const buildDir = writeBundle('me-wrongname', 'report.mjs', rejecting(401, 'UNAUTHORIZED'))
    const result = await run(buildDir, ME_BUILD_SPEC)
    expect(result.failures.map((f) => f.code)).toContain('BUNDLE_MISSING')
    expect(result.checks.find((c) => c.name === 'runtime-import')?.status).toBe('skipped')
  })

  it('하위 프로세스에는 AWS 자격 증명이 전달되지 않는다', async () => {
    const buildDir = writeBundle(
      'me-env',
      'me.mjs',
      `${dynamoSdk}export const handler = async () => {
  const leaked = Object.keys(process.env).some((k) => k.startsWith('AWS_') && k !== 'AWS_EC2_METADATA_DISABLED')
  return { statusCode: leaked ? 200 : 401, body: JSON.stringify({ error: { code: leaked ? 'LEAK' : 'UNAUTHORIZED' } }) }
}\n`,
    )
    const result = await verifyBuild(
      { buildDir, templateText: 'Parameters: {}', spec: ME_BUILD_SPEC },
      { ...createNodeVerifyBuildDeps(), env: { ...process.env, AWS_ACCESS_KEY_ID: 'x', AWS_SECRET_ACCESS_KEY: 'y' } },
    )
    expect(result.ok).toBe(true)
  })
})
