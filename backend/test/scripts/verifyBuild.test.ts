import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { afterAll, describe, expect, it } from 'vitest'
import {
  BUNDLE_FILE,
  analyzeBundle,
  buildChildEnv,
  buildRuntimeCases,
  classifySpecifier,
  createNodeVerifyBuildDeps,
  evaluateArtifactFiles,
  evaluateBundleAnalysis,
  evaluateBundleBytes,
  evaluateRuntime,
  expectedOutcome,
  parseRuntimeOutput,
  readModelConfigEnv,
  verifyBuild,
} from '../../scripts/verifyBuild'
import type { Finding, FindingCode, RunNode, RuntimeReport, VerifyBuildDeps } from '../../scripts/verifyBuild'

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const templateText = readFileSync(join(BACKEND_DIR, 'template.yaml'), 'utf8')
const SECRET = 'SECRET-VALUE-5530'

const errorCodes = (findings: Finding[]) => findings.filter((f) => f.severity === 'error').map((f) => f.code)
const warningCodes = (findings: Finding[]) => findings.filter((f) => f.severity === 'warning').map((f) => f.code)

// ---------------------------------------------------------------------------
// 산출물 파일
// ---------------------------------------------------------------------------

describe('evaluateArtifactFiles', () => {
  it('report.mjs만 있으면 통과한다', () => {
    expect(evaluateArtifactFiles(['report.mjs'])).toEqual([])
  })

  it('산출물 폴더가 없으면 ARTIFACT_DIR_MISSING이다', () => {
    expect(errorCodes(evaluateArtifactFiles(null))).toEqual(['ARTIFACT_DIR_MISSING'])
  })

  it('report.mjs가 없으면 BUNDLE_MISSING이다', () => {
    expect(errorCodes(evaluateArtifactFiles([]))).toEqual(['BUNDLE_MISSING'])
    expect(errorCodes(evaluateArtifactFiles(['index.mjs']))).toEqual(['BUNDLE_MISSING'])
  })

  it('report.js가 있으면 LEGACY_BUNDLE_PRESENT이다(report.mjs와 함께여도 같다)', () => {
    expect(errorCodes(evaluateArtifactFiles(['report.js']))).toEqual(['BUNDLE_MISSING', 'LEGACY_BUNDLE_PRESENT'])
    expect(errorCodes(evaluateArtifactFiles(['report.mjs', 'report.js']))).toEqual(['LEGACY_BUNDLE_PRESENT'])
  })

  it('소스맵 파일이 있으면 SOURCEMAP_FILE_PRESENT이다', () => {
    expect(errorCodes(evaluateArtifactFiles(['report.mjs', 'report.mjs.map']))).toEqual(['SOURCEMAP_FILE_PRESENT'])
    expect(errorCodes(evaluateArtifactFiles(['report.mjs', 'nested/other.js.map']))).toEqual(['SOURCEMAP_FILE_PRESENT'])
  })

  it('node_modules가 있으면 NODE_MODULES_PRESENT이다', () => {
    expect(errorCodes(evaluateArtifactFiles(['report.mjs', 'node_modules/x/index.js']))).toEqual(['NODE_MODULES_PRESENT'])
  })

  it('그 밖의 파일은 경고만 한다', () => {
    const findings = evaluateArtifactFiles(['report.mjs', 'package.json'])
    expect(errorCodes(findings)).toEqual([])
    expect(warningCodes(findings)).toEqual(['UNEXPECTED_FILE'])
  })
})

// ---------------------------------------------------------------------------
// 번들 바이트
// ---------------------------------------------------------------------------

describe('evaluateBundleBytes', () => {
  const encode = (text: string) => new TextEncoder().encode(text)

  it('정상적인 UTF-8 텍스트는 통과하고 한글도 읽는다', () => {
    const result = evaluateBundleBytes(encode('export const handler = () => "가나다"'))
    expect(result.findings).toEqual([])
    expect(result.text).toContain('가나다')
  })

  it('읽을 수 없으면 BUNDLE_UNREADABLE이다', () => {
    expect(errorCodes(evaluateBundleBytes(null).findings)).toEqual(['BUNDLE_UNREADABLE'])
  })

  it('빈 파일과 공백뿐인 파일은 BUNDLE_EMPTY이다', () => {
    expect(errorCodes(evaluateBundleBytes(new Uint8Array()).findings)).toEqual(['BUNDLE_EMPTY'])
    expect(errorCodes(evaluateBundleBytes(encode('  \n\t ')).findings)).toEqual(['BUNDLE_EMPTY'])
    expect(evaluateBundleBytes(new Uint8Array()).text).toBeNull()
  })

  it('잘못된 UTF-8은 BUNDLE_NOT_UTF8이다', () => {
    for (const bytes of [[0xc3, 0x28], [0xff, 0xfe, 0xfd], [0xe2, 0x82], [0x80]]) {
      const result = evaluateBundleBytes(new Uint8Array(bytes))
      expect(errorCodes(result.findings), bytes.join(',')).toEqual(['BUNDLE_NOT_UTF8'])
      expect(result.text).toBeNull()
    }
  })
})

// ---------------------------------------------------------------------------
// 정적 분석
// ---------------------------------------------------------------------------

const GOOD_SOURCE = `
import { createRequire } from "node:module";
import { join } from "node:path";
const require = createRequire(import.meta.url);
var BedrockRuntimeClient = class {};
var ConverseCommand = class {};
var handler = async () => ({ statusCode: 200 });
export { handler };
`

const analyze = (source: string) => evaluateBundleAnalysis(analyzeBundle(source))

describe('번들 정적 분석', () => {
  it('정상적인 ESM 번들은 오류와 경고가 없다', () => {
    expect(analyze(GOOD_SOURCE)).toEqual([])
  })

  it.each([
    ['export { handler }', `${GOOD_SOURCE}`],
    ['export const handler', GOOD_SOURCE.replace('var handler =', 'export const handler =').replace('export { handler };', '')],
    ['export function handler', GOOD_SOURCE.replace('var handler = async () => ({ statusCode: 200 });', 'export async function handler() {}').replace('export { handler };', '')],
    ['export { x as handler }', GOOD_SOURCE.replace('export { handler };', 'export { handler as handler, handler as other };')],
  ])('%s 형태의 handler export를 인정한다', (_label, source) => {
    expect(errorCodes(analyze(source))).toEqual([])
  })

  it('ESM 문이 없는 CommonJS 번들은 NOT_ESM과 HANDLER_EXPORT_MISSING이다', () => {
    const source = `"use strict"; class BedrockRuntimeClient {} class ConverseCommand {} module.exports = { handler: async () => ({}) };`
    expect(errorCodes(analyze(source))).toEqual(['NOT_ESM', 'HANDLER_EXPORT_MISSING'])
  })

  it('export는 있지만 handler가 없으면 HANDLER_EXPORT_MISSING만이다', () => {
    const source = GOOD_SOURCE.replace('export { handler };', 'export { handler as notTheHandler };')
    expect(errorCodes(analyze(source))).toEqual(['HANDLER_EXPORT_MISSING'])
    expect(errorCodes(analyze(GOOD_SOURCE.replace('export { handler };', 'export default handler;')))).toEqual([
      'HANDLER_EXPORT_MISSING',
    ])
  })

  it.each([
    '//# sourceMappingURL=report.mjs.map',
    '//@ sourceMappingURL=report.mjs.map',
    '/*# sourceMappingURL=data:application/json;base64,AAAA */',
    '//# sourceMappingURL=data:application/json;base64,AAAA',
  ])('%s 참조가 있으면 SOURCEMAP_REFERENCE이다', (comment) => {
    expect(errorCodes(analyze(`${GOOD_SOURCE}\n${comment}\n`))).toEqual(['SOURCEMAP_REFERENCE'])
  })

  it('sourceMappingURL이라는 단어가 일반 문자열에만 있으면 참조로 보지 않는다', () => {
    expect(errorCodes(analyze(`${GOOD_SOURCE}\nconst note = "sourceMappingURL is not used";`))).toEqual([])
  })

  it.each([
    ['정적 import', 'import { BedrockRuntimeClient as C } from "@aws-sdk/client-bedrock-runtime";'],
    ['@smithy import', 'import { Command } from "@smithy/smithy-client";'],
    ['부수 효과 import', 'import "@aws-sdk/client-bedrock-runtime";'],
    ['재내보내기', 'export * from "@smithy/types";'],
    ['동적 import', 'const m = await import("@aws-sdk/client-bedrock-runtime");'],
    ['require', 'const m = require("@aws-sdk/client-bedrock-runtime");'],
    ['__require', 'const m = __require("@smithy/node-http-handler");'],
  ])('AWS SDK를 외부로 불러오면(%s) SDK_EXTERNAL_IMPORT이다', (_label, line) => {
    expect(errorCodes(analyze(`${GOOD_SOURCE}\n${line}\n`))).toContain('SDK_EXTERNAL_IMPORT')
  })

  it('SDK 외부 import가 있고 번들 안 선언이 없으면 SDK_NOT_BUNDLED도 함께 나온다', () => {
    const source = `import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";\nexport const handler = () => 1;`
    expect(errorCodes(analyze(source))).toEqual(['SDK_EXTERNAL_IMPORT', 'SDK_NOT_BUNDLED'])
  })

  it('SDK 이름이 문자열이나 주석에만 있으면 외부 import로 보지 않는다', () => {
    const source = `${GOOD_SOURCE}\nconst s = "import x from '@aws-sdk/a'";\n// import "@smithy/b"\n`
    expect(errorCodes(analyze(source))).toEqual([])
  })

  it('외부 패키지와 파일 import를 구분한다', () => {
    expect(errorCodes(analyze(`${GOOD_SOURCE}\nimport _ from "lodash";`))).toEqual(['EXTERNAL_PACKAGE_IMPORT'])
    for (const specifier of ['./other.js', '../shared/x.js', '/abs/file.js', 'file:///x/y.js', 'C:\\\\x\\\\y.js']) {
      expect(errorCodes(analyze(`${GOOD_SOURCE}\nimport "${specifier}";`)), specifier).toEqual(['EXTERNAL_FILE_IMPORT'])
    }
  })

  it('Node 내장 모듈은 node: 접두사가 있든 없든 허용한다', () => {
    const lines = ['import "node:fs";', 'import "fs";', 'import "fs/promises";', 'import "node:fs/promises";', 'import "node:sqlite";']
    expect(errorCodes(analyze(`${GOOD_SOURCE}\n${lines.join('\n')}`))).toEqual([])
  })

  it('지정자를 알 수 없는 동적 import/require는 경고만 한다', () => {
    const source = `${GOOD_SOURCE}\nconst name = "x";\nawait import(name);\nrequire(name);`
    const findings = analyze(source)
    expect(errorCodes(findings)).toEqual([])
    expect(warningCodes(findings)).toEqual(['UNANALYZABLE_MODULE_REFERENCE'])
  })

  it('SDK 포함 근거: 선언 또는 모듈 경로 주석 중 하나가 필요하다', () => {
    const noSdk = `export const handler = () => 1;`
    expect(errorCodes(analyze(noSdk))).toEqual(['SDK_NOT_BUNDLED'])
    // 클라이언트만 있고 ConverseCommand가 없으면 부족하다.
    expect(errorCodes(analyze(`var BedrockRuntimeClient = class {};\nexport const handler = 1;`))).toEqual(['SDK_NOT_BUNDLED'])
    // 번들러가 이름을 바꾼 경우(숫자 접미사)도 인정한다.
    expect(
      errorCodes(analyze(`var BedrockRuntimeClient2 = class {};\nvar ConverseCommand3 = class {};\nexport const handler = 1;`)),
    ).toEqual([])
    // 이름이 바뀌지 않았더라도 모듈 경로 주석이 있으면 인정한다.
    expect(
      errorCodes(analyze(`// node_modules/@aws-sdk/client-bedrock-runtime/dist-es/index.js\nexport const handler = 1;`)),
    ).toEqual([])
    // 문자열 안의 이름은 선언이 아니다.
    expect(errorCodes(analyze(`const a = "BedrockRuntimeClient ConverseCommand";\nexport const handler = 1;`))).toEqual([
      'SDK_NOT_BUNDLED',
    ])
  })

  it('require를 쓰는데 createRequire가 없으면 힌트 경고를 낸다', () => {
    const source = GOOD_SOURCE.replace('import { createRequire } from "node:module";', '').replace(
      'const require = createRequire(import.meta.url);',
      'var x = __require("node:stream");',
    )
    const findings = analyze(source)
    expect(errorCodes(findings)).toEqual([])
    expect(warningCodes(findings)).toEqual(['ESM_REQUIRE_SHIM_HINT'])
    expect(warningCodes(analyze(GOOD_SOURCE + '\nvar y = __require("node:stream");'))).toEqual([])
  })

  it('구문 오류가 있는 번들은 BUNDLE_PARSE_FAILED이다', () => {
    expect(errorCodes(analyze('export const = ;;; {{{'))).toEqual(['BUNDLE_PARSE_FAILED'])
    expect(errorCodes(analyze('this is not javascript at all <<<'))).toEqual(['BUNDLE_PARSE_FAILED'])
  })

  it('classifySpecifier 분류표', () => {
    const table: [string, string][] = [
      ['node:fs', 'builtin'],
      ['fs', 'builtin'],
      ['fs/promises', 'builtin'],
      ['@aws-sdk/client-bedrock-runtime', 'sdk'],
      ['@smithy/types', 'sdk'],
      ['@aws-sdk', 'package'],
      ['@other/pkg', 'package'],
      ['lodash', 'package'],
      ['./a', 'file'],
      ['../a', 'file'],
      ['/a', 'file'],
      ['file:///a', 'file'],
    ]
    for (const [specifier, kind] of table) expect(classifySpecifier(specifier), specifier).toBe(kind)
  })
})

// ---------------------------------------------------------------------------
// 하위 프로세스 출력과 동작 비교
// ---------------------------------------------------------------------------

const MARKER = '@@VERIFY_BUILD_RESULT@@'
const cases = buildRuntimeCases()

const matchingResults = () =>
  cases.map((c) => {
    const expected = expectedOutcome(c.input)
    if (expected === null) throw new Error('case must fail validation')
    return { status: expected.status, code: expected.code, violations: expected.violations }
  })
const doneLine = (results: unknown = matchingResults()) => `${MARKER}${JSON.stringify({ stage: 'done', results })}`

describe('동작 비교용 입력', () => {
  it('네 입력 모두 소스 검증을 통과하지 못하고 설계의 위반 종류를 낸다', () => {
    expect(cases.map((c) => c.label)).toHaveLength(4)
    const outcomes = cases.map((c) => expectedOutcome(c.input))
    expect(outcomes.every((o) => o !== null && o.status === 400 && o.code === 'VALIDATION_FAILED')).toBe(true)
    const rules = outcomes.map((o) => o?.violations.map((v) => `${v.field}:${v.rule}`))
    expect(rules[0]).toEqual(['achievements:required', 'regrets:required', 'goals:required'])
    expect(rules[1]).toEqual(['achievements:too_long'])
    expect(rules[2]).toEqual(['_total:total_too_long'])
    expect(rules[3]).toEqual(['_body:unknown_field'])
  })
})

describe('parseRuntimeOutput', () => {
  it('결과 줄을 찾아 해석하고 앞뒤 잡음은 무시한다', () => {
    const line = doneLine()
    expect(parseRuntimeOutput(`noise\n${line}\nmore`)).toMatchObject({ stage: 'done' })
    expect(parseRuntimeOutput(`${line}\r\n`)).toMatchObject({ stage: 'done' })
  })

  it('마지막 결과 줄이 우선한다', () => {
    const first = `${MARKER}${JSON.stringify({ stage: 'handler', type: 'undefined' })}`
    expect(parseRuntimeOutput(`${first}\n${doneLine()}`)).toMatchObject({ stage: 'done' })
  })

  it('import 오류 상세는 100자로 자른다', () => {
    const report = parseRuntimeOutput(`${MARKER}${JSON.stringify({ stage: 'import', name: 'Error', detail: 'x'.repeat(500) })}`)
    expect(report).toMatchObject({ stage: 'import' })
    expect((report as { detail: string }).detail).toHaveLength(100)
  })

  it.each([
    ['빈 출력', ''],
    ['표식 없음', '{"stage":"done","results":[]}'],
    ['깨진 JSON', `${MARKER}{not json`],
    ['배열', `${MARKER}[]`],
    ['알 수 없는 단계', `${MARKER}${JSON.stringify({ stage: 'other' })}`],
    ['results 없음', `${MARKER}${JSON.stringify({ stage: 'done' })}`],
    ['import에 name 없음', `${MARKER}${JSON.stringify({ stage: 'import', detail: 'x' })}`],
  ])('%s은(는) null이다', (_label, stdout) => {
    expect(parseRuntimeOutput(stdout)).toBeNull()
  })
})

describe('evaluateRuntime', () => {
  const done = (results: unknown): RuntimeReport => ({ stage: 'done', results: results as never })

  it('모든 응답이 소스 검증 결과와 같으면 통과한다', () => {
    expect(evaluateRuntime(done(matchingResults()), false, cases)).toEqual([])
  })

  it('시간 초과, 해석 불가, import 실패, handler 오류를 구분한다', () => {
    expect(errorCodes(evaluateRuntime(null, true, cases))).toEqual(['IMPORT_TIMEOUT'])
    expect(errorCodes(evaluateRuntime(null, false, cases))).toEqual(['RUNTIME_OUTPUT_INVALID'])
    expect(errorCodes(evaluateRuntime({ stage: 'import', name: 'Error', detail: 'x' }, false, cases))).toEqual(['IMPORT_FAILED'])
    expect(errorCodes(evaluateRuntime({ stage: 'handler', type: 'undefined' }, false, cases))).toEqual(['HANDLER_NOT_FUNCTION'])
  })

  it('상태, 코드, violations 중 하나라도 다르면 BEHAVIOR_MISMATCH이다', () => {
    const good = matchingResults()
    const variants: unknown[][] = [
      good.map((r, i) => (i === 1 ? { ...r, status: 200 } : r)),
      good.map((r, i) => (i === 2 ? { ...r, code: 'INTERNAL' } : r)),
      good.map((r, i) => (i === 0 ? { ...r, violations: [] } : r)),
      good.map((r, i) => (i === 3 ? { ...r, violations: null } : r)),
      good.map((r, i) => (i === 3 ? { threw: 'TypeError' } : r)),
      good.slice(0, 3),
      [...good, good[0]],
    ]
    for (const results of variants) {
      expect(errorCodes(evaluateRuntime(done(results), false, cases)), JSON.stringify(results)).toContain('BEHAVIOR_MISMATCH')
    }
  })

  it('오류 메시지에 응답 내용이나 입력을 담지 않는다', () => {
    const results = matchingResults().map((r) => ({ ...r, violations: [{ field: SECRET, rule: SECRET }] }))
    expect(JSON.stringify(evaluateRuntime(done(results), false, cases))).not.toContain(SECRET)
  })
})

describe('템플릿에서 Model_Config 만들기', () => {
  it('실제 템플릿의 파라미터 기본값에서 다섯 환경 변수를 만든다', () => {
    expect(readModelConfigEnv(templateText)).toEqual({
      MODEL_ID: 'amazon.nova-lite-v1:0',
      MAX_OUTPUT_TOKENS: '2000',
      TEMPERATURE: '0.4',
      BEDROCK_TIMEOUT_MS: '22000',
      RETRY_AFTER_SECONDS: '15',
    })
  })

  it('기본값이 하나라도 없으면 null이다', () => {
    expect(readModelConfigEnv('Parameters: {}')).toBeNull()
    expect(readModelConfigEnv(templateText.replace('Default: 2000', 'Description: none'))).toBeNull()
  })

  it('하위 프로세스 환경에는 자격 증명과 부모의 다른 변수를 넘기지 않는다', () => {
    const parent = {
      PATH: '/bin',
      SystemRoot: 'C:\\Windows',
      AWS_ACCESS_KEY_ID: SECRET,
      AWS_SECRET_ACCESS_KEY: SECRET,
      AWS_SESSION_TOKEN: SECRET,
      AWS_PROFILE: SECRET,
      ARCANA_ALERT_EMAIL: SECRET,
      OTHER: SECRET,
    }
    const env = buildChildEnv({ MODEL_ID: 'a.b-v1' }, parent)
    expect(Object.keys(env).sort()).toEqual(['AWS_EC2_METADATA_DISABLED', 'MODEL_ID', 'PATH', 'SystemRoot'].sort())
    expect(JSON.stringify(env)).not.toContain(SECRET)
  })
})

// ---------------------------------------------------------------------------
// verifyBuild 전체 흐름 (가짜 파일 시스템과 가짜 Node 실행기)
// ---------------------------------------------------------------------------

const BUILD_DIR = join('C:', 'fake', 'ReportFunction')
const encode = (text: string) => new TextEncoder().encode(text)

function fakeDeps(options: {
  files?: string[] | null
  bundle?: Uint8Array | null
  stdout?: string
  timedOut?: boolean
  env?: Record<string, string | undefined>
}) {
  const calls: { args: string[]; env: Record<string, string>; stdin: string }[] = []
  const runNode: RunNode = async (args, runOptions) => {
    calls.push({ args, env: runOptions.env, stdin: runOptions.stdin })
    return { status: 0, stdout: options.stdout ?? doneLine(), timedOut: options.timedOut ?? false }
  }
  const deps: VerifyBuildDeps = {
    listFiles: () => (options.files === undefined ? [BUNDLE_FILE] : options.files),
    readFile: () => (options.bundle === undefined ? encode(GOOD_SOURCE) : options.bundle),
    runNode,
    env: options.env ?? {},
  }
  return { deps, calls }
}

const run = (deps: VerifyBuildDeps) => verifyBuild({ buildDir: BUILD_DIR, templateText }, deps)
const statuses = (result: Awaited<ReturnType<typeof run>>) => Object.fromEntries(result.checks.map((c) => [c.name, c.status]))
const failureCodes = (result: Awaited<ReturnType<typeof run>>): FindingCode[] => result.failures.map((f) => f.code)

describe('verifyBuild 흐름', () => {
  it('모든 검사를 통과하면 ok이고 다섯 검사가 모두 passed다', async () => {
    const { deps, calls } = fakeDeps({})
    const result = await run(deps)
    expect(result.ok).toBe(true)
    expect(statuses(result)).toEqual({
      artifacts: 'passed',
      'bundle-bytes': 'passed',
      'bundle-static': 'passed',
      'runtime-import': 'passed',
      'runtime-behavior': 'passed',
    })
    expect(result.failures).toEqual([])
    expect(calls).toHaveLength(1)
  })

  it('하위 프로세스에는 번들 URL, 입력 JSON, 정리된 환경만 넘긴다', async () => {
    const { deps, calls } = fakeDeps({ env: { PATH: '/bin', AWS_SECRET_ACCESS_KEY: SECRET, AWS_ACCESS_KEY_ID: SECRET } })
    await run(deps)
    const [call] = calls
    expect(call.args.slice(0, 2)).toEqual(['--input-type=module', '-e'])
    expect(call.args[3]).toMatch(/^file:\/\/\/.*report\.mjs$/)
    expect(JSON.parse(call.stdin)).toEqual(cases.map((c) => c.input))
    expect(call.env.MODEL_ID).toBe('amazon.nova-lite-v1:0')
    expect(call.env.AWS_EC2_METADATA_DISABLED).toBe('true')
    expect(JSON.stringify(call.env)).not.toContain(SECRET)
    expect(Object.keys(call.env).some((key) => key.startsWith('AWS_') && key !== 'AWS_EC2_METADATA_DISABLED')).toBe(false)
  })

  it('존재하지 않는 산출물: artifacts만 실패하고 나머지는 skipped이며 실행기를 부르지 않는다', async () => {
    for (const files of [null, [] as string[]]) {
      const { deps, calls } = fakeDeps({ files })
      const result = await run(deps)
      expect(result.ok).toBe(false)
      expect(statuses(result)).toEqual({
        artifacts: 'failed',
        'bundle-bytes': 'skipped',
        'bundle-static': 'skipped',
        'runtime-import': 'skipped',
        'runtime-behavior': 'skipped',
      })
      expect(failureCodes(result)).toEqual([files === null ? 'ARTIFACT_DIR_MISSING' : 'BUNDLE_MISSING'])
      expect(calls).toHaveLength(0)
    }
  })

  it('빈 번들, 잘못된 UTF-8, 읽기 실패는 bundle-bytes 실패이고 뒤 검사는 건너뛴다', async () => {
    const expected: [Uint8Array | null, FindingCode][] = [
      [new Uint8Array(), 'BUNDLE_EMPTY'],
      [new Uint8Array([0xc3, 0x28]), 'BUNDLE_NOT_UTF8'],
      [null, 'BUNDLE_UNREADABLE'],
    ]
    for (const [bundle, code] of expected) {
      const { deps, calls } = fakeDeps({ bundle })
      const result = await run(deps)
      expect(failureCodes(result)).toEqual([code])
      expect(statuses(result)).toMatchObject({
        artifacts: 'passed',
        'bundle-bytes': 'failed',
        'bundle-static': 'skipped',
        'runtime-import': 'skipped',
        'runtime-behavior': 'skipped',
      })
      expect(calls).toHaveLength(0)
    }
  })

  it('소스맵 파일, report.js, node_modules는 artifacts 실패이지만 번들 검사는 계속한다', async () => {
    const { deps } = fakeDeps({ files: ['report.mjs', 'report.mjs.map', 'report.js', 'node_modules/x/y.js'] })
    const result = await run(deps)
    expect(failureCodes(result).sort()).toEqual(['LEGACY_BUNDLE_PRESENT', 'NODE_MODULES_PRESENT', 'SOURCEMAP_FILE_PRESENT'])
    expect(statuses(result)).toMatchObject({ artifacts: 'failed', 'bundle-static': 'passed', 'runtime-behavior': 'passed' })
  })

  it('정적 분석 실패(ESM export 누락, 소스맵 참조, SDK 외부 import)는 bundle-static 실패다', async () => {
    const noHandler = GOOD_SOURCE.replace('export { handler };', 'export { handler as other };')
    const withMap = `${GOOD_SOURCE}\n//# sourceMappingURL=report.mjs.map`
    const external = `${GOOD_SOURCE}\nimport "@aws-sdk/client-bedrock-runtime";`
    const expected: [string, FindingCode][] = [
      [noHandler, 'HANDLER_EXPORT_MISSING'],
      [withMap, 'SOURCEMAP_REFERENCE'],
      [external, 'SDK_EXTERNAL_IMPORT'],
    ]
    for (const [source, code] of expected) {
      const { deps } = fakeDeps({ bundle: encode(source) })
      const result = await run(deps)
      expect(failureCodes(result), code).toEqual([code])
      expect(statuses(result)).toMatchObject({ 'bundle-bytes': 'passed', 'bundle-static': 'failed' })
    }
  })

  it('import 실패: runtime-import 실패, runtime-behavior는 skipped이고 import 통과로 표시하지 않는다', async () => {
    const stdout = `${MARKER}${JSON.stringify({ stage: 'import', name: 'Error', detail: 'Dynamic require of "node:stream" is not supported' })}`
    const result = await run(fakeDeps({ stdout }).deps)
    expect(failureCodes(result)).toEqual(['IMPORT_FAILED'])
    expect(statuses(result)).toMatchObject({ 'runtime-import': 'failed', 'runtime-behavior': 'skipped' })
    expect(result.ok).toBe(false)
  })

  it('handler가 함수가 아니면 HANDLER_NOT_FUNCTION이다', async () => {
    const stdout = `${MARKER}${JSON.stringify({ stage: 'handler', type: 'undefined' })}`
    const result = await run(fakeDeps({ stdout }).deps)
    expect(failureCodes(result)).toEqual(['HANDLER_NOT_FUNCTION'])
    expect(statuses(result)).toMatchObject({ 'runtime-import': 'failed', 'runtime-behavior': 'skipped' })
  })

  it('시간 초과와 해석할 수 없는 출력을 구분한다', async () => {
    const timeout = await run(fakeDeps({ stdout: '', timedOut: true }).deps)
    expect(failureCodes(timeout)).toEqual(['IMPORT_TIMEOUT'])
    const garbage = await run(fakeDeps({ stdout: 'hello' }).deps)
    expect(failureCodes(garbage)).toEqual(['RUNTIME_OUTPUT_INVALID'])
  })

  it('import는 성공했지만 응답이 다르면 runtime-behavior만 실패한다', async () => {
    const results = matchingResults().map((r, i) => (i === 1 ? { ...r, status: 200 } : r))
    const result = await run(fakeDeps({ stdout: doneLine(results) }).deps)
    expect(failureCodes(result)).toEqual(['BEHAVIOR_MISMATCH'])
    expect(statuses(result)).toMatchObject({ 'runtime-import': 'passed', 'runtime-behavior': 'failed' })
  })

  it('템플릿에서 Model_Config를 만들 수 없으면 실행하지 않고 실패한다', async () => {
    const { deps, calls } = fakeDeps({})
    const result = await verifyBuild({ buildDir: BUILD_DIR, templateText: 'Parameters: {}' }, deps)
    expect(failureCodes(result)).toEqual(['TEMPLATE_CONFIG_UNREADABLE'])
    expect(calls).toHaveLength(0)
    expect(statuses(result)).toMatchObject({ 'runtime-import': 'failed', 'runtime-behavior': 'skipped' })
  })

  it('경고는 ok에 영향을 주지 않는다', async () => {
    const result = await run(fakeDeps({ files: ['report.mjs', 'package.json'] }).deps)
    expect(result.ok).toBe(true)
    expect(result.warnings.map((w) => w.code)).toEqual(['UNEXPECTED_FILE'])
  })

  it('실패 메시지에 번들 전체 내용, 환경 변수, 비밀 값이 들어가지 않는다', async () => {
    const leaky = `${GOOD_SOURCE}\nconst token = "${SECRET}";\n//# sourceMappingURL=${SECRET}.map\nimport "@aws-sdk/${SECRET}";`
    const { deps } = fakeDeps({ bundle: encode(leaky), env: { AWS_SECRET_ACCESS_KEY: SECRET, PATH: '/bin' } })
    const result = await run(deps)
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toContain(SECRET)
    expect(JSON.stringify(result)).not.toContain('createRequire')
  })
})

// ---------------------------------------------------------------------------
// 실제 파일과 실제 Node 프로세스 (AWS 호출 없음)
// ---------------------------------------------------------------------------

describe('실제 모듈 import (하위 Node 프로세스)', () => {
  const root = mkdtempSync(join(tmpdir(), 'arcana-verify-build-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  let counter = 0
  const realRun = (files: Record<string, string | Uint8Array>) => {
    const dir = join(root, `case-${(counter += 1)}`)
    mkdirSync(dir, { recursive: true })
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content)
    return verifyBuild({ buildDir: dir, templateText }, createNodeVerifyBuildDeps())
  }

  // 템플릿이 검증하는 빌드 설정(ESM, .mjs, 소스맵 없음, SDK 번들)으로 실제 소스를 번들한다.
  const bundleReal = async (banner?: string) => {
    const outdir = join(root, `bundle-${(counter += 1)}`)
    await build({
      absWorkingDir: BACKEND_DIR,
      entryPoints: ['src/handlers/report.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'es2022',
      minify: false,
      sourcemap: false,
      outdir,
      outExtension: { '.js': '.mjs' },
      logLevel: 'silent',
      banner: banner === undefined ? undefined : { js: banner },
    })
    return outdir
  }
  const CREATE_REQUIRE_BANNER = "import { createRequire } from 'module';const require = createRequire(import.meta.url);"

  it('handler가 있는 간단한 ESM은 import에 성공하지만 동작이 달라 BEHAVIOR_MISMATCH이다', async () => {
    const result = await realRun({
      'report.mjs': `export const handler = async () => ({ statusCode: 200, body: '{}' })\nvar BedrockRuntimeClient = class {}\nvar ConverseCommand = class {}\n`,
    })
    // 입력 네 개 모두에서 응답이 소스 검증 결과와 다르다.
    expect(failureCodes(result)).toEqual(Array(cases.length).fill('BEHAVIOR_MISMATCH'))
    expect(statuses(result)).toMatchObject({ 'runtime-import': 'passed', 'runtime-behavior': 'failed' })
  }, 60_000)

  it('실제 import에서 예외가 나면 IMPORT_FAILED이다', async () => {
    const result = await realRun({
      'report.mjs': `var BedrockRuntimeClient = class {}\nvar ConverseCommand = class {}\nthrow new Error('boom')\nexport const handler = () => 1\n`,
    })
    expect(failureCodes(result)).toEqual(['IMPORT_FAILED'])
    expect(statuses(result)).toMatchObject({ 'bundle-static': 'passed', 'runtime-import': 'failed', 'runtime-behavior': 'skipped' })
  }, 60_000)

  it('handler가 함수가 아니면 실제 import 후 HANDLER_NOT_FUNCTION이다', async () => {
    const result = await realRun({
      'report.mjs': `var BedrockRuntimeClient = class {}\nvar ConverseCommand = class {}\nexport const handler = 5\n`,
    })
    expect(failureCodes(result)).toEqual(['HANDLER_NOT_FUNCTION'])
  }, 60_000)

  it('존재하지 않는 폴더, 빈 파일, 잘못된 UTF-8을 실제 파일로 구분한다', async () => {
    const missing = await verifyBuild({ buildDir: join(root, 'does-not-exist'), templateText }, createNodeVerifyBuildDeps())
    expect(failureCodes(missing)).toEqual(['ARTIFACT_DIR_MISSING'])

    expect(failureCodes(await realRun({ 'report.mjs': '' }))).toEqual(['BUNDLE_EMPTY'])
    expect(failureCodes(await realRun({ 'report.mjs': new Uint8Array([0xc3, 0x28]) }))).toEqual(['BUNDLE_NOT_UTF8'])
    expect(failureCodes(await realRun({ 'report.mjs.map': '{}' }))).toEqual(['BUNDLE_MISSING', 'SOURCEMAP_FILE_PRESENT'])
  }, 60_000)

  it('실제 소스를 올바른 설정(createRequire 배너)으로 번들하면 모든 검사를 통과한다', async () => {
    const dir = await bundleReal(CREATE_REQUIRE_BANNER)
    const result = await verifyBuild({ buildDir: dir, templateText }, createNodeVerifyBuildDeps())
    expect(result.failures).toEqual([])
    expect(result.ok).toBe(true)
    expect(statuses(result)).toEqual({
      artifacts: 'passed',
      'bundle-bytes': 'passed',
      'bundle-static': 'passed',
      'runtime-import': 'passed',
      'runtime-behavior': 'passed',
    })
    expect(result.warnings).toEqual([])
  }, 120_000)

  it('같은 소스를 배너 없이 번들하면 정적 경고와 함께 실제 import가 실패한다(현재 SAM 산출물과 같은 증상)', async () => {
    const dir = await bundleReal()
    const result = await verifyBuild({ buildDir: dir, templateText }, createNodeVerifyBuildDeps())
    expect(result.ok).toBe(false)
    expect(failureCodes(result)).toEqual(['IMPORT_FAILED'])
    expect(result.warnings.map((w) => w.code)).toContain('ESM_REQUIRE_SHIM_HINT')
    expect(statuses(result)).toMatchObject({
      'bundle-static': 'passed',
      'runtime-import': 'failed',
      'runtime-behavior': 'skipped',
    })
    expect(result.failures[0].message).toContain('Dynamic require')
  }, 120_000)
})
