import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Pass the base via a variable so Vite does not rewrite `new URL(..., import.meta.url)`.
const baseUrl = import.meta.url
const srcDir = fileURLToPath(new URL('..', baseUrl))
const rootDir = fileURLToPath(new URL('../..', baseUrl))
const selfPath = fileURLToPath(baseUrl)

function listSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return listSources(full)
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : []
  })
}

function read(path: string): string {
  return readFileSync(path, 'utf-8')
}

function findMatches(files: string[], pattern: RegExp): string[] {
  return files.flatMap((file) =>
    read(file)
      .split(/\r?\n/)
      .flatMap((line, i) => (pattern.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : [])),
  )
}

const uiFiles = ['components', 'pages', 'layouts'].flatMap((d) => listSources(join(srcDir, d)))
const allFiles = listSources(srcDir).filter((f) => f !== selfPath)

describe('소스 규칙: 색상', () => {
  // Validates: Requirements 6.12
  it('검사 대상 파일이 존재한다', () => {
    expect(uiFiles.length).toBeGreaterThan(0)
  })

  it('컴포넌트, 페이지, 레이아웃에 # 헥스 색 리터럴이 없다', () => {
    // `#main` 같은 앵커는 헥스 숫자만으로 이루어지지 않으므로 걸리지 않는다.
    expect(findMatches(uiFiles, /#[0-9a-fA-F]{3,8}\b/)).toEqual([])
  })

  it('bg-[#, text-[# 임의값이 없다', () => {
    expect(findMatches(uiFiles, /(bg|text)-\[#/)).toEqual([])
  })
})

describe('소스 규칙: 금지 항목', () => {
  // Validates: Requirements 5.7, 9.1, 9.3
  it.each([
    ['framer-motion', /framer-motion/],
    ['fetch(', /fetch\(/],
    ['XMLHttpRequest', /XMLHttpRequest/],
    ['import.meta.env', /import\.meta\.env/],
    ['aws', /\baws\b/i],
    ['amplify', /amplify/i],
    ['bedrock', /bedrock/i],
  ])('src 전체에 %s가 없다', (_label, pattern) => {
    expect(findMatches(allFiles, pattern)).toEqual([])
  })
})

describe('소스 규칙: 템플릿 잔재와 의존성', () => {
  // Validates: Requirements 9.9
  it.each(['count', 'reactLogo', 'viteLogo', 'Get started'])('App.tsx에 %s가 없다', (word) => {
    expect(read(join(srcDir, 'App.tsx'))).not.toContain(word)
  })

  it('package.json dependencies에 테스트 도구가 없다', () => {
    const pkg = JSON.parse(read(join(rootDir, 'package.json'))) as {
      dependencies?: Record<string, string>
    }
    const names = Object.keys(pkg.dependencies ?? {})
    const forbidden = names.filter(
      (n) => n === 'vitest' || n === 'jsdom' || n === 'fast-check' || n.startsWith('@testing-library/'),
    )
    expect(forbidden).toEqual([])
  })
})
