/**
 * 의존 방향: 신규(member/) → 기존. 기존 게스트 코드는 member/ 모듈을 import하지 않는다.
 * backend/shared 순수성은 sharedPurity.test.ts가 shared 아래 모든 파일(신규 포함)에 적용한다.
 *
 * Requirements: 17.1, 17.3
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const SRC_DIR = join(BACKEND_DIR, 'src')
const MEMBER_DIR = join(SRC_DIR, 'member')

const PIPELINE_DIR = join(SRC_DIR, 'pipeline')

function listTs(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return listTs(full)
    return /\.ts$/.test(name) ? [full] : []
  })
}

// 기존 게스트 경로 파일. pipeline에서는 member 전용 파일(memberPrompt 등)을 제외한다.
const GUEST_FILES = [
  join(SRC_DIR, 'handlers', 'createHandler.ts'),
  join(SRC_DIR, 'handlers', 'report.ts'),
  ...listTs(PIPELINE_DIR).filter((f) => !/[\\/]member[^\\/]*\.ts$/i.test(f)),
  join(SRC_DIR, 'bedrock', 'client.ts'),
  join(SRC_DIR, 'config', 'modelConfig.ts'),
  join(SRC_DIR, 'log', 'logger.ts'),
]

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
}

function specifiers(source: string): string[] {
  const code = stripComments(source)
  const found: string[] = []
  const patterns = [
    /\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]
  for (const re of patterns) for (const m of code.matchAll(re)) found.push(m[1])
  return found
}

function pointsToMember(file: string, spec: string): boolean {
  if (!spec.startsWith('.')) return /(?:^|\/)member(?:\/|$)/.test(spec)
  const target = resolve(dirname(file), spec)
  const rel = relative(MEMBER_DIR, target)
  return rel === '' || (!rel.startsWith('..') && !resolve(rel).startsWith('..') && !/^[a-zA-Z]:/.test(rel))
}

describe('의존 방향 (Requirements 17.1, 17.3)', () => {
  it('검사 대상 기존 파일이 모두 존재한다', () => {
    for (const file of GUEST_FILES) expect(existsSync(file), file).toBe(true)
    expect(GUEST_FILES.length).toBeGreaterThanOrEqual(8)
  })

  it.each(GUEST_FILES.map((f) => [relative(BACKEND_DIR, f).replaceAll('\\', '/'), f]))(
    '%s 는 member/ 모듈을 import하지 않는다',
    (_name, file) => {
      const bad = specifiers(readFileSync(file, 'utf8')).filter((s) => pointsToMember(file, s))
      expect(bad).toEqual([])
    },
  )

  it('감지기가 member import를 실제로 잡는다', () => {
    const f = join(SRC_DIR, 'handlers', 'report.ts')
    expect(pointsToMember(f, '../member/auth')).toBe(true)
    expect(pointsToMember(f, '../member')).toBe(true)
    expect(pointsToMember(f, './createHandler')).toBe(false)
    expect(pointsToMember(f, '../pipeline/prompt')).toBe(false)
    expect(specifiers("const m = await import('../member/x')\nimport a from '../member/y'")).toEqual([
      '../member/y',
      '../member/x',
    ])
  })

  it('backend/shared 순수성 테스트가 shared 아래 모든 소스에 적용된다', () => {
    const purity = readFileSync(join(BACKEND_DIR, 'test', 'sharedPurity.test.ts'), 'utf8')
    expect(purity).toContain('listSourceFiles(SHARED_DIR)')
    expect(purity).toMatch(/readdirSync/)
  })
})
