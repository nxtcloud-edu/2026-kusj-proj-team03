import { spawn } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'
import { parseDocument } from 'yaml'
import { REPORT_LIMITS } from '../shared/reportLimits'
import { validateReportRequest } from '../shared/reportRequest'

/**
 * `sam build` 산출물 검증 (Task 9.1).
 *
 * 빌드 기준: ESM 번들 `report.mjs`, 소스맵 없음, AWS SDK는 번들에 포함(External 없음).
 * - 판정은 순수 함수이고, 파일 읽기와 Node 실행은 주입받는다.
 * - 번들 import와 핸들러 호출은 별도 Node 프로세스에서 한다. 이 프로세스에는 템플릿 파라미터 기본값에서 만든
 *   Model_Config와 최소한의 시스템 변수만 넘기고 AWS 자격 증명은 넘기지 않는다. 검증 입력은 모두 검증 단계에서
 *   끝나므로 Bedrock과 AWS API를 호출하지 않는다.
 * - 오류 메시지는 고정 문구다. 번들 내용, 환경 변수, 하위 프로세스의 stderr를 담지 않는다.
 *
 * Requirements: 2.5, 4.15, 4.16, 14.4
 */

export type SdkMarker = 'bedrock' | 'dynamodb' | 'cognito'

/** 런타임 동작 비교 입력. `report-validation`은 기존 검증 실패 입력, `unauthenticated`는 인증 정보 없는 요청(AWS 호출 없음)이다. */
export type RuntimeBehaviorInput =
  | { kind: 'report-validation' }
  | { kind: 'unauthenticated'; event: Record<string, unknown>; expectedStatus: number; expectedCode: string }

/** 함수별 빌드 명세 */
export type BuildSpec = {
  logicalId: string
  bundleFile: string
  requiredSdkMarkers: readonly SdkMarker[]
  runtimeBehaviorInput: RuntimeBehaviorInput
}

const UNAUTHENTICATED_BEHAVIOR: RuntimeBehaviorInput = {
  kind: 'unauthenticated',
  event: {
    httpMethod: 'GET',
    path: '/me',
    headers: {},
    body: null,
    isBase64Encoded: false,
    requestContext: { requestId: 'verify-build' },
  },
  expectedStatus: 401,
  expectedCode: 'UNAUTHORIZED',
}

/** `ReportFunction` 명세는 기존 값 그대로다. */
export const REPORT_BUILD_SPEC: BuildSpec = {
  logicalId: 'ReportFunction',
  bundleFile: 'report.mjs',
  requiredSdkMarkers: ['bedrock'],
  runtimeBehaviorInput: { kind: 'report-validation' },
}
export const ME_BUILD_SPEC: BuildSpec = {
  logicalId: 'MeFunction',
  bundleFile: 'me.mjs',
  requiredSdkMarkers: ['dynamodb'],
  runtimeBehaviorInput: UNAUTHENTICATED_BEHAVIOR,
}
export const ACCOUNT_DELETION_BUILD_SPEC: BuildSpec = {
  logicalId: 'AccountDeletionFunction',
  bundleFile: 'accountDeletion.mjs',
  requiredSdkMarkers: ['dynamodb', 'cognito'],
  runtimeBehaviorInput: UNAUTHENTICATED_BEHAVIOR,
}
/** 3단계에서 쓴다. */
export const MEMBER_REPORT_BUILD_SPEC: BuildSpec = {
  logicalId: 'MemberReportFunction',
  bundleFile: 'memberReport.mjs',
  requiredSdkMarkers: ['bedrock', 'dynamodb'],
  runtimeBehaviorInput: UNAUTHENTICATED_BEHAVIOR,
}
export const BUILD_SPECS: readonly BuildSpec[] = [
  REPORT_BUILD_SPEC,
  ME_BUILD_SPEC,
  ACCOUNT_DELETION_BUILD_SPEC,
  MEMBER_REPORT_BUILD_SPEC,
]

export const buildDirRelative = (logicalId: string) => `.aws-sam/build/${logicalId}`
export const BUILD_DIR_RELATIVE = buildDirRelative(REPORT_BUILD_SPEC.logicalId)
export const BUNDLE_FILE = REPORT_BUILD_SPEC.bundleFile
export const RUNTIME_TIMEOUT_MS = 60_000
const RESULT_MARKER = '@@VERIFY_BUILD_RESULT@@'
const SDK_PREFIXES = ['@aws-sdk/', '@smithy/']
const DETAIL_MAX = 100

export type FindingCode =
  | 'ARTIFACT_DIR_MISSING'
  | 'BUNDLE_MISSING'
  | 'LEGACY_BUNDLE_PRESENT'
  | 'SOURCEMAP_FILE_PRESENT'
  | 'NODE_MODULES_PRESENT'
  | 'UNEXPECTED_FILE'
  | 'BUNDLE_UNREADABLE'
  | 'BUNDLE_EMPTY'
  | 'BUNDLE_NOT_UTF8'
  | 'BUNDLE_PARSE_FAILED'
  | 'NOT_ESM'
  | 'HANDLER_EXPORT_MISSING'
  | 'SOURCEMAP_REFERENCE'
  | 'SDK_EXTERNAL_IMPORT'
  | 'EXTERNAL_PACKAGE_IMPORT'
  | 'EXTERNAL_FILE_IMPORT'
  | 'SDK_NOT_BUNDLED'
  | 'UNANALYZABLE_MODULE_REFERENCE'
  | 'ESM_REQUIRE_SHIM_HINT'
  | 'TEMPLATE_CONFIG_UNREADABLE'
  | 'RUNTIME_NOT_RUN'
  | 'IMPORT_FAILED'
  | 'IMPORT_TIMEOUT'
  | 'RUNTIME_OUTPUT_INVALID'
  | 'HANDLER_NOT_FUNCTION'
  | 'BEHAVIOR_MISMATCH'

export type Finding = { code: FindingCode; severity: 'error' | 'warning'; message: string }

const error = (code: FindingCode, message: string): Finding => ({ code, severity: 'error', message })
const warning = (code: FindingCode, message: string): Finding => ({ code, severity: 'warning', message })

// ---------------------------------------------------------------------------
// 1. 산출물 파일 목록
// ---------------------------------------------------------------------------

/** 산출물 폴더의 파일 목록(하위 폴더 포함, `/` 구분)을 평가한다. 폴더가 없으면 null을 넘긴다. */
export function evaluateArtifactFiles(files: string[] | null, bundleFile: string = BUNDLE_FILE): Finding[] {
  if (files === null) return [error('ARTIFACT_DIR_MISSING', `산출물 폴더가 없습니다. 먼저 sam build를 실행하세요.`)]

  const legacyFile = bundleFile.replace(/\.mjs$/, '.js')
  const findings: Finding[] = []
  if (!files.includes(bundleFile)) {
    findings.push(error('BUNDLE_MISSING', `${bundleFile}이(가) 산출물에 없습니다.`))
  }
  if (files.includes(legacyFile)) {
    findings.push(error('LEGACY_BUNDLE_PRESENT', `${legacyFile}가 함께 있습니다. 번들은 ${bundleFile} 하나여야 합니다.`))
  }
  if (files.some((file) => file.endsWith('.map'))) {
    findings.push(error('SOURCEMAP_FILE_PRESENT', '소스맵 파일(.map)이 생성되어 있습니다. 소스맵은 만들지 않기로 했습니다.'))
  }
  if (files.some((file) => file.split('/').includes('node_modules'))) {
    findings.push(error('NODE_MODULES_PRESENT', '산출물에 node_modules가 들어 있습니다. 의존성은 번들에 포함되어야 합니다.'))
  }
  const extras = files.filter(
    (file) => file !== bundleFile && file !== legacyFile && !file.endsWith('.map') && !file.split('/').includes('node_modules'),
  )
  if (extras.length > 0) {
    findings.push(warning('UNEXPECTED_FILE', `${bundleFile} 외의 파일이 ${extras.length}개 있습니다.`))
  }
  return findings
}

// ---------------------------------------------------------------------------
// 2. 번들 바이트: 비어 있지 않은 UTF-8 텍스트
// ---------------------------------------------------------------------------

export type BundleBytesResult = { findings: Finding[]; text: string | null }

export function evaluateBundleBytes(bytes: Uint8Array | null): BundleBytesResult {
  if (bytes === null) return { findings: [error('BUNDLE_UNREADABLE', '번들을 읽을 수 없습니다.')], text: null }
  if (bytes.byteLength === 0) return { findings: [error('BUNDLE_EMPTY', '번들이 비어 있습니다.')], text: null }
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return { findings: [error('BUNDLE_NOT_UTF8', '번들이 올바른 UTF-8 텍스트가 아닙니다.')], text: null }
  }
  if (text.trim() === '') return { findings: [error('BUNDLE_EMPTY', '번들이 비어 있습니다.')], text: null }
  return { findings: [], text }
}

// ---------------------------------------------------------------------------
// 3. 번들 정적 분석 (실제 구문 분석)
// ---------------------------------------------------------------------------

export type BundleAnalysis = {
  parseOk: boolean
  /** import/export 문이 하나라도 있는가 */
  hasEsmSyntax: boolean
  exportedNames: string[]
  /** 정적 import와 재내보내기의 모듈 지정자 */
  imports: string[]
  /** 문자열 리터럴 지정자를 쓰는 동적 import() */
  dynamicImports: string[]
  /** 문자열 리터럴 지정자를 쓰는 require()/__require() */
  requireCalls: string[]
  /** 지정자가 문자열 리터럴이 아니어서 분석할 수 없는 참조 수 */
  unanalyzableReferences: number
  /** `createRequire`를 가져오는 import가 있는가 */
  importsCreateRequire: boolean
  /** 번들 안에 선언된 BedrockRuntimeClient, ConverseCommand 이름이 있는가(번들러가 이름을 바꾼 접미사 숫자 허용) */
  declaresBedrockClient: boolean
  declaresConverseCommand: boolean
  /** esbuild가 모듈마다 남기는 경로 주석으로 확인한 Bedrock 런타임 SDK 모듈 수 */
  sdkPathComments: number
  /** `sourceMappingURL` 주석이 있는가 */
  hasSourceMappingUrl: boolean
  /** 번들 안에서 코드가 확인된 DynamoDB, Cognito SDK (경로 주석 또는 클라이언트 클래스 선언) */
  bundledSdks?: SdkMarker[]
}

const SOURCE_MAPPING_URL = /\/\/[#@]\s*sourceMappingURL=|\/\*[#@]\s*sourceMappingURL=/
const BEDROCK_CLIENT_NAME = /^BedrockRuntimeClient\d*$/
const CONVERSE_COMMAND_NAME = /^ConverseCommand\d*$/
const DYNAMODB_CLIENT_NAME = /^DynamoDBClient\d*$/
const COGNITO_CLIENT_NAME = /^CognitoIdentityProviderClient\d*$/

export function analyzeBundle(text: string): BundleAnalysis {
  const analysis: BundleAnalysis = {
    parseOk: true,
    hasEsmSyntax: false,
    exportedNames: [],
    imports: [],
    dynamicImports: [],
    requireCalls: [],
    unanalyzableReferences: 0,
    importsCreateRequire: false,
    declaresBedrockClient: false,
    declaresConverseCommand: false,
    sdkPathComments: (text.match(/^\/\/ node_modules\/@aws-sdk\/client-bedrock-runtime\//gm) ?? []).length,
    hasSourceMappingUrl: SOURCE_MAPPING_URL.test(text),
    bundledSdks: [],
  }
  const declaredSdks = new Set<SdkMarker>()
  const hasSdkPath = (name: string) => new RegExp(`^// node_modules/@aws-sdk/${name}/`, 'm').test(text)
  if (hasSdkPath('client-dynamodb') || hasSdkPath('lib-dynamodb')) declaredSdks.add('dynamodb')
  if (hasSdkPath('client-cognito-identity-provider')) declaredSdks.add('cognito')

  let source: ts.SourceFile
  try {
    source = ts.createSourceFile(BUNDLE_FILE, text, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS)
  } catch {
    return { ...analysis, parseOk: false }
  }
  // 구문 오류가 있으면 분석 결과를 믿을 수 없다.
  const diagnostics = (source as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics
  if (Array.isArray(diagnostics) && diagnostics.length > 0) return { ...analysis, parseOk: false }

  const noteDeclaredName = (name: string) => {
    if (BEDROCK_CLIENT_NAME.test(name)) analysis.declaresBedrockClient = true
    if (CONVERSE_COMMAND_NAME.test(name)) analysis.declaresConverseCommand = true
    if (DYNAMODB_CLIENT_NAME.test(name)) declaredSdks.add('dynamodb')
    if (COGNITO_CLIENT_NAME.test(name)) declaredSdks.add('cognito')
  }

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      analysis.hasEsmSyntax = true
      if (ts.isStringLiteral(node.moduleSpecifier)) analysis.imports.push(node.moduleSpecifier.text)
      const bindings = node.importClause?.namedBindings
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if ((element.propertyName ?? element.name).text === 'createRequire') analysis.importsCreateRequire = true
        }
      }
    } else if (ts.isExportDeclaration(node)) {
      analysis.hasEsmSyntax = true
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) analysis.imports.push(node.moduleSpecifier.text)
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const element of node.exportClause.elements) analysis.exportedNames.push(element.name.text)
      }
    } else if (ts.isExportAssignment(node)) {
      analysis.hasEsmSyntax = true
      analysis.exportedNames.push('default')
    } else if (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      analysis.hasEsmSyntax = true
      if (ts.isVariableStatement(node)) {
        for (const declaration of node.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name)) analysis.exportedNames.push(declaration.name.text)
        }
      } else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) {
        analysis.exportedNames.push(node.name.text)
      }
    }

    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const first = node.arguments[0]
      const literal = first !== undefined && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))
      if (callee.kind === ts.SyntaxKind.ImportKeyword) {
        if (literal) analysis.dynamicImports.push((first as ts.StringLiteral).text)
        else analysis.unanalyzableReferences += 1
      } else if (ts.isIdentifier(callee) && (callee.text === 'require' || callee.text === '__require')) {
        if (literal) analysis.requireCalls.push((first as ts.StringLiteral).text)
        else analysis.unanalyzableReferences += 1
      }
    }

    if ((ts.isClassDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name) noteDeclaredName(node.name.text)
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) noteDeclaredName(node.name.text)

    ts.forEachChild(node, visit)
  }
  visit(source)
  analysis.bundledSdks = [...declaredSdks]
  return analysis
}

/** 모듈 지정자를 분류한다. */
export function classifySpecifier(specifier: string): 'builtin' | 'sdk' | 'file' | 'package' {
  if (specifier.startsWith('node:')) return 'builtin'
  if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('file:') || /^[A-Za-z]:[\\/]/.test(specifier)) {
    return 'file'
  }
  if (SDK_PREFIXES.some((prefix) => specifier.startsWith(prefix))) return 'sdk'
  return builtinModules.includes(specifier) ? 'builtin' : 'package'
}

const SDK_LABEL: Record<Exclude<SdkMarker, 'bedrock'>, string> = { dynamodb: 'DynamoDB', cognito: 'Cognito' }

export function evaluateBundleAnalysis(
  analysis: BundleAnalysis,
  requiredSdkMarkers: readonly SdkMarker[] = REPORT_BUILD_SPEC.requiredSdkMarkers,
): Finding[] {
  if (!analysis.parseOk) return [error('BUNDLE_PARSE_FAILED', '번들을 JavaScript로 해석하지 못했습니다.')]

  const findings: Finding[] = []

  if (!analysis.hasEsmSyntax) {
    findings.push(error('NOT_ESM', '번들에 ESM import/export 문이 없습니다. ESM 형식이어야 합니다.'))
  }
  if (!analysis.exportedNames.includes('handler')) {
    findings.push(error('HANDLER_EXPORT_MISSING', '번들이 handler를 export하지 않습니다.'))
  }
  if (analysis.hasSourceMappingUrl) {
    findings.push(error('SOURCEMAP_REFERENCE', '번들에 sourceMappingURL 참조가 있습니다.'))
  }

  const references = [...analysis.imports, ...analysis.dynamicImports, ...analysis.requireCalls]
  const kinds = new Set(references.map(classifySpecifier))
  if (kinds.has('sdk')) {
    findings.push(error('SDK_EXTERNAL_IMPORT', 'AWS SDK(@aws-sdk/*, @smithy/*)를 외부 패키지로 불러옵니다. 번들에 포함되어야 합니다.'))
  }
  if (kinds.has('package')) {
    findings.push(error('EXTERNAL_PACKAGE_IMPORT', 'Node 내장 모듈이 아닌 외부 패키지를 불러옵니다.'))
  }
  if (kinds.has('file')) {
    findings.push(error('EXTERNAL_FILE_IMPORT', '번들 밖의 파일을 상대 경로나 절대 경로로 불러옵니다.'))
  }
  if (analysis.unanalyzableReferences > 0) {
    findings.push(
      warning('UNANALYZABLE_MODULE_REFERENCE', `지정자를 알 수 없는 동적 import/require가 ${analysis.unanalyzableReferences}건 있습니다.`),
    )
  }

  // SDK 포함 근거: 번들 안의 선언(구문 분석) 또는 모듈 경로 주석. 외부 import가 없다는 것과 함께 본다.
  const declared = analysis.declaresBedrockClient && analysis.declaresConverseCommand
  if (requiredSdkMarkers.includes('bedrock') && !declared && analysis.sdkPathComments === 0) {
    findings.push(error('SDK_NOT_BUNDLED', '번들에서 Bedrock 런타임 SDK 코드를 찾지 못했습니다.'))
  }
  for (const marker of requiredSdkMarkers) {
    if (marker === 'bedrock') continue
    if (!(analysis.bundledSdks ?? []).includes(marker)) {
      findings.push(error('SDK_NOT_BUNDLED', `번들에서 ${SDK_LABEL[marker]} SDK 코드를 찾지 못했습니다.`))
    }
  }

  // ESM에는 require가 없다. 번들이 __require를 쓰는데 createRequire가 없으면 import 시 실패할 가능성이 크다.
  if (analysis.requireCalls.length > 0 && !analysis.importsCreateRequire) {
    findings.push(
      warning(
        'ESM_REQUIRE_SHIM_HINT',
        '번들이 require()를 쓰지만 createRequire가 없습니다. ESM에서는 import 시 실패할 수 있습니다(실제 import 검사로 확인).',
      ),
    )
  }
  return findings
}

// ---------------------------------------------------------------------------
// 4. 실제 import와 5. 동작 비교
// ---------------------------------------------------------------------------

export type RuntimeCase = { label: string; input: unknown }

/** 검증 단계에서 끝나는 고정 입력. Bedrock을 호출하지 않는다. */
export function buildRuntimeCases(
  behavior: RuntimeBehaviorInput = REPORT_BUILD_SPEC.runtimeBehaviorInput,
): RuntimeCase[] {
  if (behavior.kind === 'unauthenticated') return [{ label: 'request without credentials', input: behavior.event }]
  const fill = (n: number) => '가'.repeat(n)
  const base = { achievements: 'a', regrets: 'b', goals: 'c' }
  return [
    { label: 'empty object', input: {} },
    { label: 'one field over the field limit', input: { ...base, achievements: fill(REPORT_LIMITS.fieldMax + 1) } },
    {
      label: 'total over the total limit',
      input: {
        achievements: fill(REPORT_LIMITS.fieldMax),
        regrets: fill(REPORT_LIMITS.fieldMax),
        goals: fill(REPORT_LIMITS.fieldMax),
      },
    },
    { label: 'extra field', input: { ...base, extra: 'x' } },
  ]
}

export type ExpectedOutcome = { status: number; code: string; violations: { field: string; rule: string }[] }

/** 소스의 validateReportRequest로 기대 응답을 만든다. 이 입력들은 모두 검증에 실패해야 한다. */
export function expectedOutcome(input: unknown): ExpectedOutcome | null {
  const result = validateReportRequest(input)
  if (result.ok) return null
  return {
    status: 400,
    code: 'VALIDATION_FAILED',
    violations: result.violations.map((v) => ({ field: v.field, rule: v.rule })),
  }
}

export type RuntimeReport =
  | { stage: 'import'; name: string; detail: string }
  | { stage: 'handler'; type: string }
  | {
      stage: 'done'
      results: ({ status: number; code: string | null; violations: { field: string; rule: string }[] | null } | { threw: string })[]
    }

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 하위 프로세스 출력에서 결과 한 줄을 찾아 해석한다. 형식이 맞지 않으면 null이다. */
export function parseRuntimeOutput(stdout: string): RuntimeReport | null {
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((l) => l.startsWith(RESULT_MARKER))
  if (line === undefined) return null
  let value: unknown
  try {
    value = JSON.parse(line.slice(RESULT_MARKER.length))
  } catch {
    return null
  }
  if (!isObject(value)) return null
  if (value.stage === 'import' && typeof value.name === 'string' && typeof value.detail === 'string') {
    return { stage: 'import', name: value.name, detail: value.detail.slice(0, DETAIL_MAX) }
  }
  if (value.stage === 'handler' && typeof value.type === 'string') return { stage: 'handler', type: value.type }
  if (value.stage === 'done' && Array.isArray(value.results)) {
    return { stage: 'done', results: value.results as never }
  }
  return null
}

export type RunNodeResult = { status: number | null; stdout: string; timedOut: boolean }
export type RunNode = (
  args: string[],
  options: { env: Record<string, string>; stdin: string; timeoutMs: number },
) => Promise<RunNodeResult>

/** 하위 Node 프로세스에서 실행할 스크립트. 번들 URL은 첫 인자, 입력 목록은 표준 입력(JSON)으로 받는다. */
const CHILD_SCRIPT = `
const MARK = ${JSON.stringify(RESULT_MARKER)}
const out = (value) => process.stdout.write('\\n' + MARK + JSON.stringify(value) + '\\n')
const silent = () => {}
console.log = silent; console.info = silent; console.warn = silent; console.error = silent; console.debug = silent
const chunks = []
for await (const chunk of process.stdin) chunks.push(chunk)
const cases = JSON.parse(Buffer.concat(chunks).toString('utf8'))
let mod
try {
  mod = await import(process.argv[1])
} catch (e) {
  out({ stage: 'import', name: String((e && e.name) || 'Error'), detail: String((e && e.message) || '').replace(/\\s+/g, ' ').slice(0, ${DETAIL_MAX}) })
  process.exit(0)
}
if (typeof mod.handler !== 'function') {
  out({ stage: 'handler', type: typeof mod.handler })
  process.exit(0)
}
const results = []
const eventMode = process.argv[2] === 'event'
for (const input of cases) {
  try {
    const response = await mod.handler(eventMode ? input : {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
      isBase64Encoded: false,
      requestContext: { requestId: 'verify-build' },
    })
    const body = JSON.parse(response.body)
    results.push({
      status: response.statusCode,
      code: (body && body.error && body.error.code) || null,
      violations: (body && body.error && body.error.violations) || null,
    })
  } catch (e) {
    results.push({ threw: String((e && e.name) || 'Error') })
  }
}
out({ stage: 'done', results })
process.exit(0)
`

/** Model_Config 환경 변수에 대응하는 템플릿 파라미터 */
const ENV_FROM_PARAMETERS: Record<string, string> = {
  MODEL_ID: 'ModelId',
  MAX_OUTPUT_TOKENS: 'MaxOutputTokens',
  TEMPERATURE: 'Temperature',
  BEDROCK_TIMEOUT_MS: 'BedrockTimeoutMs',
  RETRY_AFTER_SECONDS: 'RetryAfterSeconds',
}

/** 템플릿 파라미터 기본값에서 Model_Config 환경 변수를 만든다. 하나라도 없으면 null이다. */
export function readModelConfigEnv(templateText: string): Record<string, string> | null {
  const document = parseDocument(templateText, { logLevel: 'silent' })
  const env: Record<string, string> = {}
  for (const [name, parameter] of Object.entries(ENV_FROM_PARAMETERS)) {
    const value = document.getIn(['Parameters', parameter, 'Default'])
    if (typeof value !== 'string' && typeof value !== 'number') return null
    env[name] = String(value)
  }
  return env
}

/** 하위 프로세스에 넘기는 환경. 자격 증명과 부모의 다른 환경 변수는 넘기지 않는다. */
export function buildChildEnv(modelConfig: Record<string, string>, parent: Readonly<Record<string, string | undefined>>) {
  const env: Record<string, string> = { ...modelConfig, AWS_EC2_METADATA_DISABLED: 'true' }
  // Windows에서 Node가 동작하려면 시스템 경로 변수가 필요하다. 비밀 값이 아니다.
  for (const name of ['SystemRoot', 'SYSTEMROOT', 'PATH', 'Path']) {
    const value = parent[name]
    if (value !== undefined) env[name] = value
  }
  return env
}

export function evaluateRuntime(
  report: RuntimeReport | null,
  timedOut: boolean,
  cases: RuntimeCase[],
  behavior: RuntimeBehaviorInput = REPORT_BUILD_SPEC.runtimeBehaviorInput,
): Finding[] {
  if (timedOut) return [error('IMPORT_TIMEOUT', `번들 import와 핸들러 호출이 ${RUNTIME_TIMEOUT_MS / 1000}초 안에 끝나지 않았습니다.`)]
  if (report === null) return [error('RUNTIME_OUTPUT_INVALID', '번들을 실행한 프로세스의 결과를 해석하지 못했습니다.')]
  if (report.stage === 'import') {
    return [error('IMPORT_FAILED', `번들을 import하지 못했습니다(${report.name}: ${report.detail}).`)]
  }
  if (report.stage === 'handler') {
    return [error('HANDLER_NOT_FUNCTION', `번들의 handler가 함수가 아닙니다(${report.type}).`)]
  }

  const findings: Finding[] = []
  if (report.results.length !== cases.length) {
    return [error('BEHAVIOR_MISMATCH', '핸들러 호출 결과의 개수가 입력과 다릅니다.')]
  }
  cases.forEach((testCase, index) => {
    const actual = report.results[index]
    if (behavior.kind === 'unauthenticated') {
      if ('threw' in actual) {
        findings.push(error('BEHAVIOR_MISMATCH', `"${testCase.label}" 호출에서 핸들러가 예외를 던졌습니다.`))
      } else if (actual.status !== behavior.expectedStatus || actual.code !== behavior.expectedCode) {
        findings.push(error('BEHAVIOR_MISMATCH', `"${testCase.label}"의 응답이 기대한 ${behavior.expectedStatus} 거부와 다릅니다.`))
      }
      return
    }
    const expected = expectedOutcome(testCase.input)
    if (expected === null) {
      findings.push(error('BEHAVIOR_MISMATCH', `검증 입력 "${testCase.label}"이(가) 소스 검증을 통과해 비교할 수 없습니다.`))
    } else if ('threw' in actual) {
      findings.push(error('BEHAVIOR_MISMATCH', `"${testCase.label}" 호출에서 핸들러가 예외를 던졌습니다.`))
    } else if (
      actual.status !== expected.status ||
      actual.code !== expected.code ||
      JSON.stringify(actual.violations) !== JSON.stringify(expected.violations)
    ) {
      findings.push(error('BEHAVIOR_MISMATCH', `"${testCase.label}"의 응답이 소스 validateReportRequest 결과와 다릅니다.`))
    }
  })
  return findings
}

// ---------------------------------------------------------------------------
// 전체 검증
// ---------------------------------------------------------------------------

export type CheckName = 'artifacts' | 'bundle-bytes' | 'bundle-static' | 'runtime-import' | 'runtime-behavior'
export type CheckStatus = 'passed' | 'failed' | 'skipped'

export type VerifyBuildResult = {
  ok: boolean
  checks: { name: CheckName; status: CheckStatus }[]
  failures: Finding[]
  warnings: Finding[]
}

export type VerifyBuildDeps = {
  /** 폴더 안의 모든 파일(하위 폴더 포함, `/` 구분). 폴더가 없으면 null */
  listFiles: (dir: string) => string[] | null
  /** 파일 바이트. 읽을 수 없으면 null */
  readFile: (path: string) => Uint8Array | null
  runNode: RunNode
  /** 부모 프로세스 환경(하위 프로세스에 일부 시스템 변수만 복사한다) */
  env: Readonly<Record<string, string | undefined>>
}

export type VerifyBuildOptions = {
  /** `.aws-sam/build/ReportFunction`의 절대 경로 */
  buildDir: string
  /** template.yaml 내용 */
  templateText: string
  /** 함수별 빌드 명세. 없으면 `ReportFunction` 명세다. */
  spec?: BuildSpec
}

export async function verifyBuild(options: VerifyBuildOptions, deps: VerifyBuildDeps): Promise<VerifyBuildResult> {
  const checks: VerifyBuildResult['checks'] = []
  const failures: Finding[] = []
  const warnings: Finding[] = []

  const record = (name: CheckName, findings: Finding[]) => {
    const errors = findings.filter((f) => f.severity === 'error')
    failures.push(...errors)
    warnings.push(...findings.filter((f) => f.severity === 'warning'))
    checks.push({ name, status: errors.length > 0 ? 'failed' : 'passed' })
    return errors.length === 0
  }
  const skip = (name: CheckName) => checks.push({ name, status: 'skipped' })

  const spec = options.spec ?? REPORT_BUILD_SPEC
  const bundlePath = join(options.buildDir, spec.bundleFile)

  // 1. 산출물 파일
  const files = deps.listFiles(options.buildDir)
  record('artifacts', evaluateArtifactFiles(files, spec.bundleFile))

  // 2. 번들 바이트. 번들이 없으면 읽지 않는다.
  let text: string | null = null
  if (files !== null && files.includes(spec.bundleFile)) {
    const bytes = evaluateBundleBytes(deps.readFile(bundlePath))
    text = bytes.text
    record('bundle-bytes', bytes.findings)
  } else {
    skip('bundle-bytes')
  }

  // 3. 정적 분석
  if (text !== null) record('bundle-static', evaluateBundleAnalysis(analyzeBundle(text), spec.requiredSdkMarkers))
  else skip('bundle-static')

  // 4, 5. 실제 import와 동작 비교. 번들 텍스트가 있을 때만 실행한다.
  // Model_Config는 Bedrock을 쓰는 함수에만 필요하다. 그 밖의 함수에는 넘기지 않는다.
  const modelConfig = spec.requiredSdkMarkers.includes('bedrock') ? readModelConfigEnv(options.templateText) : {}
  if (text === null) {
    skip('runtime-import')
    skip('runtime-behavior')
  } else if (modelConfig === null) {
    failures.push(error('TEMPLATE_CONFIG_UNREADABLE', '템플릿 파라미터 기본값에서 Model_Config를 만들지 못했습니다.'))
    checks.push({ name: 'runtime-import', status: 'failed' }, { name: 'runtime-behavior', status: 'skipped' })
  } else {
    const behavior = spec.runtimeBehaviorInput
    const cases = buildRuntimeCases(behavior)
    const run = await deps.runNode(
      [
        '--input-type=module',
        '-e',
        CHILD_SCRIPT,
        pathToFileURL(bundlePath).href,
        ...(behavior.kind === 'unauthenticated' ? ['event'] : []),
      ],
      {
        env: buildChildEnv(modelConfig, deps.env),
        stdin: JSON.stringify(cases.map((c) => c.input)),
        timeoutMs: RUNTIME_TIMEOUT_MS,
      },
    )
    const report = parseRuntimeOutput(run.stdout)
    const importedOk = report !== null && report.stage === 'done'

    if (!importedOk) {
      // import 또는 handler 단계에서 멈췄다. 동작 비교는 실행하지 못했다.
      record('runtime-import', evaluateRuntime(report, run.timedOut, cases))
      skip('runtime-behavior')
    } else {
      record('runtime-import', [])
      record('runtime-behavior', evaluateRuntime(report, run.timedOut, cases, behavior))
    }
  }

  return { ok: failures.length === 0, checks, failures, warnings }
}

// ---------------------------------------------------------------------------
// 실제 파일 시스템과 프로세스 실행기
// ---------------------------------------------------------------------------

function listFilesRecursive(dir: string, prefix = ''): string[] | null {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return null
  }
  const files: string[] = []
  for (const entry of entries) {
    const name = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) files.push(`${name}/`, ...(listFilesRecursive(join(dir, entry.name), name) ?? []))
    else files.push(name)
  }
  return files
}

export const nodeRunNode: RunNode = (args, options) =>
  new Promise((resolve) => {
    // stderr는 읽지 않는다. 하위 프로세스의 오류 출력이 이 도구의 출력에 섞이지 않게 한다.
    const child = spawn(process.execPath, args, { env: options.env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    let stdout = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, options.timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
      if (stdout.length > 1_000_000) child.kill()
    })
    child.on('error', () => {
      clearTimeout(timer)
      resolve({ status: null, stdout: '', timedOut: false })
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      resolve({ status, stdout, timedOut })
    })
    child.stdin.on('error', () => undefined)
    child.stdin.end(options.stdin)
  })

export function createNodeVerifyBuildDeps(): VerifyBuildDeps {
  return {
    // 폴더 항목('x/')은 목록에서 걸러 파일만 돌려준다. node_modules 판정은 파일 경로로 한다.
    listFiles: (dir) => listFilesRecursive(dir)?.filter((entry) => !entry.endsWith('/')) ?? null,
    readFile: (path) => {
      try {
        return new Uint8Array(readFileSync(path))
      } catch {
        return null
      }
    },
    runNode: nodeRunNode,
    env: process.env,
  }
}

// ---------------------------------------------------------------------------
// 명령줄 진입점: 실패하면 종료 코드 1
// ---------------------------------------------------------------------------

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))

// 다른 스크립트(deploy.ts)에 번들되어도 이 파일의 main이 실행되지 않도록, 진입 파일 이름이 verifyBuild일 때만 실행한다.
function isMainModule(): boolean {
  const entry = process.argv[1]
  return entry !== undefined && /^verifyBuild\.(?:mjs|js|ts)$/.test(basename(entry))
}

/** 인자로 함수 논리 ID를 받는다. 없으면 `ReportFunction`만 검증한다(기존 동작). */
export async function main(logicalIds: readonly string[] = []): Promise<number> {
  const backendDir = join(SCRIPT_DIR, '..')
  const specs = logicalIds.length === 0 ? [REPORT_BUILD_SPEC] : logicalIds.map((id) => BUILD_SPECS.find((s) => s.logicalId === id))
  if (specs.some((spec) => spec === undefined)) {
    process.stdout.write('verifyBuild: 실패 (알 수 없는 함수 ID)\n')
    return 1
  }
  const templateText = readFileSync(join(backendDir, 'template.yaml'), 'utf8')
  const lines: string[] = []
  let ok = true
  for (const spec of specs as BuildSpec[]) {
    const result = await verifyBuild(
      { buildDir: join(backendDir, buildDirRelative(spec.logicalId)), templateText, spec },
      createNodeVerifyBuildDeps(),
    )
    ok = ok && result.ok
    lines.push(
      ...result.checks.map((check) => `[${check.status}] ${check.name}`),
      ...result.warnings.map((finding) => `경고 ${finding.code}: ${finding.message}`),
      ...result.failures.map((finding) => `실패 ${finding.code}: ${finding.message}`),
    )
  }
  lines.push(ok ? 'verifyBuild: 통과' : 'verifyBuild: 실패')
  process.stdout.write(`${lines.join('\n')}\n`)
  return ok ? 0 : 1
}

if (isMainModule()) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    () => {
      process.stdout.write('verifyBuild: 실패 (예기치 않은 오류)\n')
      process.exit(1)
    },
  )
}
