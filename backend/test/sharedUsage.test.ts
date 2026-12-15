import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// Requirements 4.14, 4.15, 4.16: 프론트엔드(src/api)와 Lambda(backend/src)는
// backend/shared의 같은 검증 함수와 한도 상수만 쓰고, 자체 구현이나 숫자 복사본을 두지 않는다.

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const ROOT_DIR = join(BACKEND_DIR, '..')
const SHARED_DIR = join(BACKEND_DIR, 'shared')
const SCAN_DIRS = [join(BACKEND_DIR, 'src'), join(ROOT_DIR, 'src', 'api')]

const SOURCE_FILE = /\.(?:ts|tsx)$/
const LIMIT_NUMBERS = new Set([600, 1500, 16384])

function listFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFiles(full))
    else if (SOURCE_FILE.test(entry.name)) out.push(full)
  }
  return out
}

type Parsed = {
  file: string
  rel: string
  imports: { from: string; names: string[] }[]
  declared: string[]
  numbers: number[]
  identifiers: Set<string>
}

function parse(file: string): Parsed {
  const text = readFileSync(file, 'utf8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true)
  const imports: Parsed['imports'] = []
  const declared: string[] = []
  const numbers: number[] = []
  const identifiers = new Set<string>()

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const names: string[] = []
      const bindings = node.importClause?.namedBindings
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) names.push((element.propertyName ?? element.name).text)
      }
      imports.push({ from: node.moduleSpecifier.text, names })
    }
    if (ts.isFunctionDeclaration(node) && node.name) declared.push(node.name.text)
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) declared.push(node.name.text)
    if (ts.isNumericLiteral(node)) numbers.push(Number(node.text.replace(/_/g, '')))
    if (ts.isIdentifier(node)) identifiers.add(node.text)
    ts.forEachChild(node, visit)
  }
  visit(source)

  return { file, rel: relative(ROOT_DIR, file).replace(/\\/g, '/'), imports, declared, numbers, identifiers }
}

const files = SCAN_DIRS.flatMap(listFiles)
  .filter((f) => !/\.(?:test|spec)\./.test(f))
  .map(parse)
const lambdaFiles = files.filter((f) => f.rel.startsWith('backend/src/'))
const clientFiles = files.filter((f) => f.rel.startsWith('src/api/'))

/** import 경로가 backend/shared 안의 지정한 모듈을 가리키는지 확인한다. */
function resolvesToShared(file: string, from: string, moduleName: string): boolean {
  if (!from.startsWith('.')) return false
  return resolve(dirname(file), from) === join(SHARED_DIR, moduleName)
}

describe('shared validation usage (static)', () => {
  it('scans both the Lambda and the frontend API client', () => {
    expect(lambdaFiles.length).toBeGreaterThan(0)
    expect(clientFiles.length).toBeGreaterThan(0)
  })

  it.each([
    ['backend/src', () => lambdaFiles],
    ['src/api', () => clientFiles],
  ])('%s imports validateReportRequest from backend/shared/reportRequest', (_label, get) => {
    const users = get().filter((f) => f.identifiers.has('validateReportRequest'))
    expect(users.length).toBeGreaterThan(0)
    for (const f of users) {
      const importing = f.imports.filter((i) => i.names.includes('validateReportRequest'))
      expect(importing.length, f.rel).toBe(1)
      expect(resolvesToShared(f.file, importing[0].from, 'reportRequest'), f.rel).toBe(true)
    }
  })

  it('has no second implementation of validation or code point counting outside backend/shared', () => {
    for (const f of files) {
      expect(f.declared, f.rel).not.toContain('validateReportRequest')
      expect(f.declared, f.rel).not.toContain('countCodePoints')
    }
  })

  it('reads limits only through REPORT_LIMITS imported from backend/shared/reportLimits', () => {
    for (const f of files) {
      if (!f.identifiers.has('REPORT_LIMITS')) continue
      const importing = f.imports.filter((i) => i.names.includes('REPORT_LIMITS'))
      expect(importing.length, f.rel).toBe(1)
      expect(resolvesToShared(f.file, importing[0].from, 'reportLimits'), f.rel).toBe(true)
      expect(f.declared, f.rel).not.toContain('REPORT_LIMITS')
    }
    // 한도를 쓰는 Lambda 코드가 실제로 존재한다(본문 크기 검사).
    expect(lambdaFiles.some((f) => f.identifiers.has('REPORT_LIMITS'))).toBe(true)
  })

  it('has no copy of the limit numbers (600, 1500, 16384) outside backend/shared', () => {
    for (const f of files) {
      const copies = f.numbers.filter((n) => LIMIT_NUMBERS.has(n))
      expect(copies, f.rel).toEqual([])
    }
  })

  it('does not duplicate the limits as same-named constants', () => {
    for (const f of files) {
      for (const name of ['fieldMax', 'fieldMin', 'totalMax', 'bodyMaxBytes']) {
        expect(f.declared, `${f.rel} ${name}`).not.toContain(name)
      }
    }
  })
})

describe('createHandler import closure (static)', () => {
  // createHandler와 그것이 (상대 경로로) 불러오는 모든 파일은 AWS SDK를 import하지 않아야
  // 루트(프론트엔드) 테스트 환경에서 불러올 수 있다.
  function closure(entry: string): Parsed[] {
    const seen = new Map<string, Parsed>()
    const queue = [entry]
    while (queue.length > 0) {
      const file = queue.pop() as string
      if (seen.has(file)) continue
      const parsed = parse(file)
      seen.set(file, parsed)
      for (const i of parsed.imports) {
        if (!i.from.startsWith('.')) continue
        const base = resolve(dirname(file), i.from)
        queue.push(`${base}.ts`)
      }
    }
    return [...seen.values()]
  }

  it('never imports an AWS SDK package', () => {
    const entry = join(BACKEND_DIR, 'src', 'handlers', 'createHandler.ts')
    const all = closure(entry)
    expect(all.length).toBeGreaterThan(3)
    for (const f of all) {
      for (const i of f.imports) {
        expect(i.from.startsWith('@aws-sdk/'), `${f.rel} imports ${i.from}`).toBe(false)
        expect(i.from.startsWith('@smithy/'), `${f.rel} imports ${i.from}`).toBe(false)
      }
    }
    // Bedrock 어댑터는 createHandler의 import 대상이 아니다.
    expect(all.some((f) => f.rel === 'backend/src/bedrock/client.ts')).toBe(false)
  })
})
