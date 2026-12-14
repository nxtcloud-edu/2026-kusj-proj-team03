import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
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
const apiDir = join(srcDir, 'api')
const apiConfigPath = join(apiDir, 'config.ts')
const isInApiDir = (f: string) => f.startsWith(apiDir + sep)
// fetch( 는 src/api/ 밖에서만 금지한다.
const nonApiFiles = allFiles.filter((f) => !isInApiDir(f))
// import.meta.env 는 src/api/config.ts 안의 import.meta.env.VITE_API_BASE_URL 접근만 허용한다.
// 그 밖의 파일에서는 모든 import.meta.env 사용이, config.ts 안에서도 다른 접근이 위반이다.
const envAccess = /import\s*\.\s*meta\s*\.\s*env/g
const allowedEnvTail = /^\s*\.\s*VITE_API_BASE_URL(?![\w$])/

function findEnvViolations(file: string, text: string): string[] {
  const isConfig = file === apiConfigPath
  return [...text.matchAll(envAccess)].flatMap((m) => {
    const end = (m.index ?? 0) + m[0].length
    if (isConfig && allowedEnvTail.test(text.slice(end))) return []
    const line = text.slice(0, m.index).split(/\r?\n/).length
    return [`${file}:${line}: ${text.split(/\r?\n/)[line - 1].trim()}`]
  })
}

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
    ['XMLHttpRequest', /XMLHttpRequest/],
    ['aws', /\baws\b/i],
    ['amplify', /amplify/i],
    ['bedrock', /bedrock/i],
    ['localStorage', /localStorage/],
    ['sessionStorage', /sessionStorage/],
    ['document.cookie', /document\.cookie/],
  ])('src 전체에 %s가 없다', (_label, pattern) => {
    expect(findMatches(allFiles, pattern)).toEqual([])
  })
})

describe('소스 규칙: 허용 범위가 좁은 항목', () => {
  const fetchPattern = /fetch\(/

  it('src/api/ 밖에는 fetch(가 없다', () => {
    expect(findMatches(nonApiFiles, fetchPattern)).toEqual([])
  })

  it('import.meta.env는 src/api/config.ts의 VITE_API_BASE_URL 접근에만 쓰인다', () => {
    const violations = allFiles.flatMap((f) => findEnvViolations(f, read(f)))
    expect(violations).toEqual([])
  })

  it('src/api/config.ts가 검사 대상에 있고 실제로 VITE_API_BASE_URL을 읽는다', () => {
    expect(allFiles).toContain(apiConfigPath)
    expect(read(apiConfigPath)).toMatch(/import\.meta\.env\.VITE_API_BASE_URL/)
  })

  describe('import.meta.env 판정', () => {
    const otherApi = join(apiDir, 'reportClient.ts')
    const outside = join(srcDir, 'components', 'Header.tsx')
    const base = 'const v = import.meta.env.VITE_API_BASE_URL'

    it('config.ts의 import.meta.env.VITE_API_BASE_URL은 허용한다', () => {
      expect(findEnvViolations(apiConfigPath, base)).toEqual([])
    })

    it('config.ts의 import.meta.env.VITE_SECRET은 거부한다', () => {
      expect(findEnvViolations(apiConfigPath, 'const v = import.meta.env.VITE_SECRET')).toHaveLength(1)
      expect(findEnvViolations(apiConfigPath, `${base}X`)).toHaveLength(1)
    })

    it('config.ts의 import.meta.env 다른 속성 접근은 거부한다', () => {
      expect(findEnvViolations(apiConfigPath, 'const v = import.meta.env')).toHaveLength(1)
      expect(findEnvViolations(apiConfigPath, 'const v = import.meta.env.MODE')).toHaveLength(1)
      expect(findEnvViolations(apiConfigPath, "const v = import.meta.env['VITE_API_BASE_URL']")).toHaveLength(1)
      expect(findEnvViolations(apiConfigPath, 'const { MODE } = import.meta.env')).toHaveLength(1)
      // 허용된 접근과 허용되지 않은 접근이 한 파일에 섞이면 후자만 보고한다.
      expect(findEnvViolations(apiConfigPath, `${base}\nconst w = import.meta.env.DEV`)).toHaveLength(1)
    })

    it('다른 src/api 파일의 import.meta.env.VITE_API_BASE_URL은 거부한다', () => {
      expect(findEnvViolations(otherApi, base)).toHaveLength(1)
    })

    it('src/api 이외의 파일의 import.meta.env 사용은 거부한다', () => {
      expect(findEnvViolations(outside, base)).toHaveLength(1)
      expect(findEnvViolations(outside, 'const v = import.meta.env')).toHaveLength(1)
      expect(findEnvViolations(join(srcDir, 'api-extra', 'config.ts'), base)).toHaveLength(1)
    })

    it('import.meta.env가 없는 코드는 어디서나 통과한다', () => {
      expect(findEnvViolations(outside, 'const v = 1')).toEqual([])
    })
  })

  it('허용 범위 판정: src/api/ 안의 파일만 fetch 검사에서 빠진다', () => {
    expect(isInApiDir(join(apiDir, 'reportClient.ts'))).toBe(true)
    expect(isInApiDir(join(srcDir, 'components', 'Header.tsx'))).toBe(false)
    expect(isInApiDir(join(srcDir, 'api-extra', 'x.ts'))).toBe(false)
    expect(isInApiDir(join(srcDir, 'api.ts'))).toBe(false)
  })

  it('허용 범위 밖의 파일이 검사 대상에 들어 있어 위반 시 실패한다', () => {
    const fakeOutside = join(srcDir, 'components', 'Fake.tsx')
    const fakeApi = join(apiDir, 'other.ts')
    const files = [fakeOutside, fakeApi, apiConfigPath]
    expect(files.filter((f) => !isInApiDir(f))).toEqual([fakeOutside])
    expect(fetchPattern.test('await fetch(url)')).toBe(true)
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
