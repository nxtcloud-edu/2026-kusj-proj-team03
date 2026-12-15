import { readdirSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// Requirements 14.2: backend/shared/** 는 프론트엔드와 Lambda가 함께 쓰므로
// AWS SDK, Node 내장 모듈, 그 밖의 패키지, DOM 전역, import.meta.env를 쓰지 않는다.

const SHARED_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'shared')
const SOURCE_EXT = /\.(?:[cm]?[jt]s|[jt]sx)$/
const TEST_FILE = /\.(?:test|spec)\.[^.]+$/

const BUILTINS = new Set(builtinModules.map((name) => name.replace(/^node:/, '')))
const DOM_GLOBALS = [
  'window',
  'document',
  'localStorage',
  'sessionStorage',
  'navigator',
  'fetch',
  'XMLHttpRequest',
  'location',
]
const GLOBAL_OBJECTS = ['globalThis', 'self', 'global']

/**
 * 주석을 제거한다. keepStrings가 false이면 문자열과 템플릿 리터럴 내용도 비운다(따옴표는 유지).
 */
export function stripSource(source: string, keepStrings: boolean): string {
  let out = ''
  let i = 0
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++
    } else if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      const stop = end === -1 ? source.length : end + 2
      out += source.slice(i, stop).replace(/[^\n]/g, ' ')
      i = stop
    } else if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1
      while (j < source.length && source[j] !== ch) {
        if (source[j] === '\\') j++
        if (ch !== '`' && source[j] === '\n') break
        j++
      }
      const body = source.slice(i + 1, j)
      out += keepStrings ? ch + body + ch : ch + body.replace(/[^\n]/g, ' ') + ch
      i = j + 1
    } else {
      out += ch
      i++
    }
  }
  return out
}

function classify(specifier: string): string | null {
  if (specifier.startsWith('./') || specifier.startsWith('../')) return null
  if (specifier.startsWith('@aws-sdk/') || specifier === 'aws-sdk' || specifier.startsWith('aws-sdk/')) {
    return `AWS SDK import "${specifier}"`
  }
  if (specifier.startsWith('node:') || BUILTINS.has(specifier) || BUILTINS.has(specifier.split('/')[0])) {
    return `Node built-in import "${specifier}"`
  }
  return `non-relative package import "${specifier}"`
}

function isPropertyNamePosition(node: ts.Identifier): boolean {
  const parent = node.parent
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node
  if (ts.isQualifiedName(parent)) return parent.right === node
  if (ts.isBindingElement(parent)) return parent.propertyName === node
  if (ts.isShorthandPropertyAssignment(parent)) return false
  return (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) ||
      ts.isEnumMember(parent)) &&
    parent.name === node
  )
}

/** `globalThis.x`, `globalThis[x]`처럼 접근 대상으로만 쓰인 경우(접근은 별도로 검사한다). */
function isAccessTarget(node: ts.Identifier): boolean {
  const parent = node.parent
  return (
    (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === node
  )
}
/**
 * 위반 설명 목록을 돌려준다. 비어 있으면 순수하다.
 * TypeScript AST로 검사하므로 주석, 문자열, 정규식 리터럴 내용은 보지 않고
 * 템플릿 보간 `${...}` 안의 표현식은 코드로 검사한다.
 */
export function findViolations(source: string): string[] {
  const violations: string[] = []
  const sourceFile = ts.createSourceFile('shared.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)

  const checkSpecifier = (node: ts.Expression | undefined) => {
    if (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
      const problem = classify(node.text)
      if (problem) violations.push(problem)
    }
  }

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      checkSpecifier(node.moduleSpecifier)
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      checkSpecifier(node.moduleReference.expression)
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression
      const isImport = callee.kind === ts.SyntaxKind.ImportKeyword
      if (isImport || (ts.isIdentifier(callee) && callee.text === 'require')) {
        const arg = node.arguments[0]
        if (!arg) {
          // 인자가 없으면 모듈을 가져오지 않는다.
        } else if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
          checkSpecifier(arg)
        } else {
          violations.push(`dynamic import/require with non-literal argument near "${node.getText(sourceFile)}"`)
        }
      }
    } else if (ts.isPropertyAccessExpression(node)) {
      if (ts.isMetaProperty(node.expression) && node.expression.keywordToken === ts.SyntaxKind.ImportKeyword) {
        if (node.expression.name.text === 'meta' && node.name.text === 'env') violations.push('import.meta.env')
      }
      if (
        ts.isIdentifier(node.expression) &&
        GLOBAL_OBJECTS.includes(node.expression.text) &&
        DOM_GLOBALS.includes(node.name.text)
      ) {
        violations.push(`DOM global "${node.name.text}"`)
      }
    } else if (ts.isElementAccessExpression(node)) {
      const arg = node.argumentExpression
      if (ts.isIdentifier(node.expression) && GLOBAL_OBJECTS.includes(node.expression.text)) {
        if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
          if (DOM_GLOBALS.includes(arg.text)) violations.push(`DOM global "${arg.text}"`)
        } else {
          // 정적으로 확인할 수 없는 계산 속성 접근은 fail-closed로 거부한다.
          violations.push(`unverifiable global object access near "${node.getText(sourceFile)}"`)
        }
      }
    } else if (ts.isIdentifier(node) && DOM_GLOBALS.includes(node.text) && !isPropertyNamePosition(node)) {
      violations.push(`DOM global "${node.text}"`)
    } else if (
      ts.isIdentifier(node) &&
      GLOBAL_OBJECTS.includes(node.text) &&
      !isPropertyNamePosition(node) &&
      !isAccessTarget(node)
    ) {
      // 전역 객체 자체를 변수에 담거나 전달하면 이후 접근을 검증할 수 없으므로 거부한다.
      violations.push(`unverifiable global object reference "${node.text}"`)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)

  return violations
}
function listSourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '__tests__') continue
      files.push(...listSourceFiles(full))
    } else if (SOURCE_EXT.test(entry.name) && !TEST_FILE.test(entry.name)) {
      files.push(full)
    }
  }
  return files
}

describe('backend/shared 순수성 (Requirements 14.2)', () => {
  const files = listSourceFiles(SHARED_DIR)

  it('검사할 소스 파일이 있다', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it.each(files.map((file) => [relative(SHARED_DIR, file).replaceAll('\\', '/'), file]))(
    '%s 에 금지된 import나 전역이 없다',
    (_name, file) => {
      expect(findViolations(readFileSync(file, 'utf8'))).toEqual([])
    },
  )
})

describe('순수성 검사기 자체 검증', () => {
  const flagged: Array<[string, string]> = [
    ['AWS SDK v3 import', "import { BedrockClient } from '@aws-sdk/client-bedrock'"],
    ['AWS SDK v2 import', "import AWS from 'aws-sdk'"],
    ['node: 접두사 import', "import { readFileSync } from 'node:fs'"],
    ['접두사 없는 내장 모듈', "import { join } from 'path'"],
    ['내장 모듈 하위 경로', "import { readFile } from 'fs/promises'"],
    ['export from 내장 모듈', "export { createHash } from 'crypto'"],
    ['side-effect import', "import 'node:process'"],
    ['동적 import', "const m = await import('node:os')"],
    ['require', "const fs = require('fs')"],
    ['다른 패키지', "import { z } from 'zod'"],
    ['리터럴이 아닌 동적 import', 'const m = await import(name)'],
    ['import.meta.env', 'const mode = import.meta.env.MODE'],
    ['window', 'const w = window.innerWidth'],
    ['document', 'document.title = "x"'],
    ['localStorage', "localStorage.setItem('a', 'b')"],
    ['sessionStorage', "sessionStorage.getItem('a')"],
    ['navigator', 'const ua = navigator.userAgent'],
    ['fetch', "await fetch('/api')"],
    ['XMLHttpRequest', 'const x = new XMLHttpRequest()'],
    ['location', 'const h = location.href'],
    ['globalThis 경유', 'globalThis.fetch(url)'],
    ['globalThis["window"]', 'globalThis["window"];'],
    ['self["document"]', 'self["document"];'],
    ['global["fetch"]', 'global["fetch"];'],
    ['globalThis[name]', 'globalThis[name];'],
    ['self[key]', 'self[key];'],
    ['global[템플릿 치환]', 'global[`${property}`];'],
    ['const g = globalThis', 'const g = globalThis;'],
    ['const g = self', 'const g = self;'],
    ['const g = global', 'const g = global;'],
    ['alias를 통한 g.window', 'const g = globalThis;\ng.window;'],
    ['템플릿 보간 속 window', 'export const url = `https://x/${window.location.href}`'],
    ['여러 줄 import', "import {\n  a,\n  b,\n} from 'node:util'"],
  ]
  it.each(flagged)('위반으로 판정: %s', (_name, source) => {
    expect(findViolations(source).length).toBeGreaterThan(0)
  })

  const allowed: Array<[string, string]> = [
    ['상대 경로 import', "import { REPORT_LIMITS } from './reportLimits'"],
    ['상위 상대 경로', "import type { X } from '../tarot/majorArcana'"],
    ['상대 경로 export from', "export * from './retryAfter'"],
    ['주석 속 금지어', "// import fs from 'fs'\n/* window.document fetch() */\nexport const a = 1"],
    ['문자열 속 금지어', "export const msg = 'use window or fetch with node:fs'"],
    ['템플릿 속 금지어', 'export const msg = `document ${1} localStorage`'],
    ['속성 이름', 'const o = { location: 1, fetch: 2 }\nexport const v = o.location + o.fetch'],
    ['Array.from', "export const a = Array.from('abc')"],
    ['일반 객체의 대괄호 접근', 'const obj = { window: 1 }\nexport const v = obj["window"]'],
    ['일반 객체의 동적 속성 접근', 'const obj = { a: 1 }\nconst key = "a"\nexport const v = obj[key] + obj[`${key}`]'],
    ['전역 객체의 DOM이 아닌 정적 접근', 'export const m = globalThis["Math"]'],
    ['DOM 이름을 가진 일반 객체 선언', 'const obj = { window: 1 }\nexport const v = obj.window'],
    ['식별자의 일부', 'export const windowSize = 1, documentId = 2'],
    ['일반 템플릿 문자열 속 window, document, fetch', 'export const msg = `window document fetch`'],
    ['정규식 리터럴 /window|document/', 'export const re = /window|document/\nexport const ok = re.test(`x`)'],
  ]
  it.each(allowed)('통과로 판정: %s', (_name, source) => {
    expect(findViolations(source)).toEqual([])
  })

  it('stripSource는 줄 수를 유지하며 주석과 문자열 내용을 비운다', () => {
    const source = "const a = 'window' // fetch\n/* a\nb */\nconst b = `x`"
    const stripped = stripSource(source, false)
    expect(stripped.split('\n')).toHaveLength(source.split('\n').length)
    expect(stripped).not.toMatch(/window|fetch/)
  })
})
