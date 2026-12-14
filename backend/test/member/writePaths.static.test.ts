import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// Requirements 14.11 / design 3.7.4 쓰기 경로 추적표 / T-01 (정적 부분)
// 1) DynamoDB 쓰기 커맨드는 DynamoRecordStore와 그 헬퍼 transact.ts에서만 만든다.
// 2) 기록을 만드는 쓰기는 상태를 따로 읽어 판정하지 않고, 같은 요청(TransactWriteItems)의 조건으로 확인한다.
// 한계(V-M12): 이 테스트는 소스 텍스트와 AST만 본다. 조건식이 DynamoDB에서 실제로 평가되는 동작은 InMemory 모사로도 확인하지 못하며,
// 요청 모양 단언(각 스토어 테스트)과 배포 후 통합 테스트가 맡는다.

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SRC_DIR = join(BACKEND_DIR, 'src')
const SCAN_DIRS = [join(SRC_DIR, 'handlers'), join(SRC_DIR, 'member')]
const ALLOWED_WRITERS = ['member/dynamoRecordStore.ts', 'member/transact.ts']
const STORE_FILE = join(SRC_DIR, 'member', 'dynamoRecordStore.ts')

const WRITE_COMMANDS = [
  'PutCommand',
  'UpdateCommand',
  'DeleteCommand',
  'TransactWriteCommand',
  'BatchWriteCommand',
  'PutItemCommand',
  'UpdateItemCommand',
  'DeleteItemCommand',
  'TransactWriteItemsCommand',
  'BatchWriteItemCommand',
]
const WRITE_RE = new RegExp(`\\b(${WRITE_COMMANDS.join('|')})\\b`)

function listTs(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return listTs(full)
    return name.endsWith('.ts') ? [full] : []
  })
}

const rel = (file: string) => relative(SRC_DIR, file).split('\\').join('/')

/** 주석을 지운 소스. 설명 글의 커맨드 이름이 결과를 흐리지 않게 한다. */
function code(file: string): string {
  const text = readFileSync(file, 'utf8')
  const out: string[] = []
  const scanner = ts.createScanner(ts.ScriptTarget.ES2022, false, ts.LanguageVariant.Standard, text)
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    if (kind === ts.SyntaxKind.SingleLineCommentTrivia || kind === ts.SyntaxKind.MultiLineCommentTrivia) continue
    out.push(scanner.getTokenText())
  }
  return out.join(' ')
}

/** `DynamoRecordStore` 클래스의 메서드 본문 텍스트. */
function methodBodies(): Map<string, string> {
  const text = readFileSync(STORE_FILE, 'utf8')
  const source = ts.createSourceFile(STORE_FILE, text, ts.ScriptTarget.ES2022, true)
  const bodies = new Map<string, string>()
  source.forEachChild((node) => {
    if (!ts.isClassDeclaration(node) || node.name?.text !== 'DynamoRecordStore') return
    for (const member of node.members) {
      if (ts.isMethodDeclaration(member) && member.body && ts.isIdentifier(member.name)) {
        bodies.set(member.name.text, member.body.getText(source))
      }
    }
  })
  return bodies
}

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const files = SCAN_DIRS.flatMap(listTs)

describe('쓰기 커맨드는 DynamoRecordStore와 transact.ts에서만 만든다', () => {
  it('검사 대상 파일을 찾는다', () => {
    expect(files.length).toBeGreaterThan(10)
    for (const w of ALLOWED_WRITERS) expect(files.map(rel)).toContain(w)
  })

  it('src/handlers와 src/member의 나머지 파일에는 쓰기 커맨드 이름이 없다', () => {
    const offenders = files.filter((f) => !ALLOWED_WRITERS.includes(rel(f))).filter((f) => WRITE_RE.test(code(f)))
    expect(offenders.map(rel)).toEqual([])
  })

  it('DynamoDB SDK 모듈은 허용된 파일만 가져오고, 읽기 전용 파일은 읽기 커맨드만 가져온다', () => {
    const sdk = /from\s+'(@aws-sdk\/(?:lib-dynamodb|client-dynamodb))'/
    const importers = files.filter((f) => sdk.test(stripComments(readFileSync(f, 'utf8')))).map(rel)
    expect(importers.sort()).toEqual(['member/dynamoReadTable.ts', 'member/dynamoRecordStore.ts', 'member/transact.ts'])
    expect(code(join(SRC_DIR, 'member', 'dynamoReadTable.ts'))).not.toMatch(WRITE_RE)
  })

  it('테스트 대역 InMemoryRecordStore는 SDK를 가져오지 않는다', () => {
    const text = stripComments(readFileSync(join(SRC_DIR, 'member', 'inMemoryRecordStore.ts'), 'utf8'))
    expect(text).not.toMatch(/@aws-sdk\//)
  })

  it('단독 PutCommand는 없다. 항목 생성은 조건이 붙은 TransactWriteItems 안의 Put뿐이다', () => {
    for (const f of ALLOWED_WRITERS) expect(code(join(SRC_DIR, f)), f).not.toMatch(/\bnew\s+(PutCommand|PutItemCommand)\b/)
  })

  it('transact.ts의 쓰기는 TransactWriteCommand 하나다', () => {
    const matches = code(join(SRC_DIR, 'member', 'transact.ts')).match(new RegExp(WRITE_RE.source, 'g')) ?? []
    expect(new Set(matches)).toEqual(new Set(['TransactWriteCommand']))
  })
})

describe('쓰기 경로는 상태를 별도 읽기로 판정하지 않고 같은 요청의 조건으로 확인한다', () => {
  const bodies = methodBodies()
  const READ_BEFORE_WRITE = /\bGetCommand\b|\bQueryCommand\b|\bgetMeta\s*\(|\breadMeta\b|\bresolveMetaFailure\s*\(|\.send\s*\(/

  it('DynamoRecordStore의 쓰기 메서드를 모두 찾는다', () => {
    for (const name of ['putRecord', 'deleteRecord', 'beginPurge', 'setConsent', 'requestAccountDeletion']) {
      expect(bodies.has(name), name).toBe(true)
    }
  })

  it('putRecord와 deleteRecord는 transactWrite 앞에서 아무것도 읽지 않는다', () => {
    for (const name of ['putRecord', 'deleteRecord']) {
      const body = stripComments(bodies.get(name) as string)
      const at = body.indexOf('transactWrite(')
      expect(at, name).toBeGreaterThan(0)
      expect(body.slice(0, at), name).not.toMatch(READ_BEFORE_WRITE)
    }
  })

  it('putRecord와 deleteRecord의 읽기는 요청이 취소된 뒤 응답을 고르는 용도뿐이다', () => {
    for (const name of ['putRecord', 'deleteRecord']) {
      const body = stripComments(bodies.get(name) as string)
      const at = body.indexOf('transactWrite(')
      const after = body.slice(at)
      // 읽기는 취소 사유(ConditionalCheckFailed) 분기 안에서만 일어난다.
      const reads = [...after.matchAll(/resolveMetaFailure\s*\(/g)].map((m) => m.index as number)
      const failedAt = after.indexOf("'ConditionalCheckFailed'")
      expect(reads.length, name).toBeGreaterThan(0)
      for (const r of reads) expect(r, name).toBeGreaterThan(failedAt)
    }
  })

  it('각 쓰기 메서드는 META 상태 조건(가드)을 같은 transactWrite 요청에 싣는다', () => {
    const guards: Record<string, RegExp> = {
      putRecord: /writeGuard\([^)]*\)[\s\S]*ConditionCheck[\s\S]*guard\.ConditionExpression/,
      deleteRecord: /ConditionCheck[\s\S]*ACTIVE_GUARD\.ConditionExpression/,
      beginPurge: /purgeBeginGuard\([\s\S]*guard\.ConditionExpression/,
      setConsent: /FIRST_CONSENT_GUARD[\s\S]*consentUpdateGuard\([\s\S]*consentGuard\.ConditionExpression/,
      requestAccountDeletion: /DELETE_BEGIN_GUARD[\s\S]*guard\.ConditionExpression[\s\S]*ConditionCheck/,
    }
    for (const [name, re] of Object.entries(guards)) {
      const body = stripComments(bodies.get(name) as string)
      expect(body, name).toMatch(re)
      expect(body, name).toMatch(/transactWrite\(/)
    }
  })

  it('모든 transactWrite 호출은 조건식을 가진 항목을 싣는다', () => {
    const text = stripComments(readFileSync(STORE_FILE, 'utf8'))
    const calls = [...text.matchAll(/transactWrite\(\s*(?:this\.)?(?:client|this\.client)\s*,/g)]
    expect(calls.length).toBeGreaterThanOrEqual(8)
    for (const c of calls) {
      const start = c.index as number
      const window = text.slice(start, start + 2500)
      expect(window, `offset ${start}`).toMatch(/ConditionExpression|\.ConditionExpression/)
    }
  })

  it('JavaScript에서 읽은 META의 state를 비교해 쓰기를 허용하지 않는다', () => {
    const text = code(STORE_FILE)
    expect(text).not.toMatch(/\.\s*state\s*(===|!==|==|!=)/)
    expect(text).not.toMatch(/\bstate\s*(===|!==)\s*'(ACTIVE|DELETING)'/)
  })
})
