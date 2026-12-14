import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseDocument } from 'yaml'
import { foundationModelArn, isFoundationModelId } from '../../shared/modelId'
import type {
  ModelAvailabilityInput,
  ModelMetadataInput,
  SmokeResult,
} from '../../shared/modelVerification'
import { TARGET_REGION } from '../predeploy'

/**
 * 배포 계획: 모델 ID 단일 결정, 스모크 규칙, 검증 증거 (Task 9.3).
 *
 * - AWS SDK를 import하지 않고 AWS를 호출하지 않는다. 호출 결과는 호출자(verifyModel.ts, deploy.ts)가 넘긴다.
 * - 판정은 순수 함수다. 파일 입출력은 `EvidenceStore`로 주입한다.
 * - 결과와 증거에는 환경 변수 값, 사용자 입력, 자격 증명, 오류 메시지를 담지 않는다.
 *
 * Requirements: 9.1, 9.9, 9.10, 9.11
 */

// ---------------------------------------------------------------------------
// 모델 ID 단일 결정
// ---------------------------------------------------------------------------

export type PlanFailureCode =
  | 'MODEL_ID_INVALID'
  | 'MODEL_ID_UNRESOLVED'
  | 'SKIP_SMOKE_REJECTED_FIRST_DEPLOY'
  | 'SKIP_SMOKE_REJECTED_MODEL_CHANGED'

export type PlanFailure = { code: PlanFailureCode; message: string }

export type ResolvedModel = Readonly<{
  modelId: string
  /** 같은 ID에서 만든 Foundation Model ARN. 배포 주체 정책과 Lambda 권한 비교에 쓴다. */
  modelArn: string
  source: 'env' | 'template'
}>

export type ModelIdResolution = { ok: true; model: ResolvedModel } | { ok: false; failure: PlanFailure }

/**
 * 템플릿의 `Parameters.ModelId.Default`를 읽는다. 모델 ID 기본값의 유일한 출처다.
 * CloudFormation 단축 태그는 이 값을 읽는 데 필요 없으므로 경고만 끄고 파싱한다.
 */
export function readTemplateModelIdDefault(templateText: string): string | null {
  const value = parseDocument(templateText, { logLevel: 'silent' }).getIn(['Parameters', 'ModelId', 'Default'])
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * 배포에 쓸 모델 ID를 정한다. 배포 시작 때 한 번만 호출하고, 이후 단계는 반환된 `model`을 그대로 쓴다.
 * 우선순위: `ARCANA_MODEL_ID`(환경 변수) > 템플릿 기본값. 코드에 모델 ID를 두지 않는다.
 * 값이 형식에 맞지 않으면 실패하며 값은 출력하지 않는다.
 */
export function resolveModelId(input: {
  env: Readonly<Record<string, string | undefined>>
  templateText: string
}): ModelIdResolution {
  const fromEnv = input.env.ARCANA_MODEL_ID
  const source = fromEnv !== undefined ? 'env' : 'template'
  const candidate = (fromEnv !== undefined ? fromEnv : readTemplateModelIdDefault(input.templateText))?.trim()

  if (candidate === undefined) {
    return {
      ok: false,
      failure: { code: 'MODEL_ID_UNRESOLVED', message: '템플릿에서 모델 ID 기본값을 읽지 못했습니다.' },
    }
  }
  if (!isFoundationModelId(candidate)) {
    return {
      ok: false,
      failure: {
        code: 'MODEL_ID_INVALID',
        message:
          source === 'env'
            ? 'ARCANA_MODEL_ID가 직접 호출 Foundation Model ID 형식이 아닙니다.'
            : '템플릿의 모델 ID 기본값이 직접 호출 Foundation Model ID 형식이 아닙니다.',
      },
    }
  }
  return {
    ok: true,
    model: Object.freeze({ modelId: candidate, modelArn: foundationModelArn(candidate), source }),
  }
}

// ---------------------------------------------------------------------------
// 검증 응답 정규화 (필드 누락과 알 수 없는 값은 실패로 이어진다)
// ---------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

/**
 * `GetFoundationModel` 응답에서 판정 입력을 꺼낸다. 필요한 필드가 하나라도 없거나 형식이 다르면 null이고,
 * `evaluateModelVerification`이 이를 `CHECK_CALL_FAILED`로 처리한다.
 */
export function toMetadataInput(response: unknown): ModelMetadataInput | null {
  if (!isRecord(response) || !isRecord(response.modelDetails)) return null
  const { inferenceTypesSupported, outputModalities, modelLifecycle } = response.modelDetails
  if (!isStringArray(inferenceTypesSupported) || !isStringArray(outputModalities)) return null
  if (!isRecord(modelLifecycle) || typeof modelLifecycle.status !== 'string') return null
  return {
    inferenceTypes: inferenceTypesSupported,
    outputModalities,
    lifecycleStatus: modelLifecycle.status,
  }
}

/**
 * `GetFoundationModelAvailability` 응답에서 판정 입력을 꺼낸다. 네 필드가 문자열이 아니면 null이다.
 * 문서에 없는 새 상태 값은 그대로 넘겨 판정 함수가 실패로 처리한다.
 */
export function toAvailabilityInput(response: unknown): ModelAvailabilityInput | null {
  if (!isRecord(response)) return null
  const { regionAvailability, authorizationStatus, entitlementAvailability, agreementAvailability } = response
  if (
    typeof regionAvailability !== 'string' ||
    typeof authorizationStatus !== 'string' ||
    typeof entitlementAvailability !== 'string' ||
    !isRecord(agreementAvailability) ||
    typeof agreementAvailability.status !== 'string'
  ) {
    return null
  }
  const input: ModelAvailabilityInput = {
    region: regionAvailability,
    authorization: authorizationStatus,
    entitlement: entitlementAvailability,
    agreement: agreementAvailability.status,
  }
  // errorMessage가 있으면(형식과 관계없이) 약관 사용 불가로 본다. 메시지 내용은 옮기지 않는다.
  if (agreementAvailability.errorMessage !== undefined && agreementAvailability.errorMessage !== null) {
    input.agreementError = 'present'
  }
  return input
}

// ---------------------------------------------------------------------------
// 스모크 규칙
// ---------------------------------------------------------------------------

/** 스모크 호출의 출력 토큰 상한(design.md 단계 3). */
export const SMOKE_MAX_TOKENS = 5
const SMOKE_PROMPT = 'Reply with OK.'

/** 스모크용 Converse 요청. 사용자 입력이 들어가지 않는 고정 문장이다. */
export function buildSmokeRequest(modelId: string) {
  return {
    modelId,
    messages: [{ role: 'user' as const, content: [{ text: SMOKE_PROMPT }] }],
    inferenceConfig: { maxTokens: SMOKE_MAX_TOKENS },
  }
}

export type SmokeReason = 'first_deploy' | 'model_changed' | 'same_model'

export type SmokeDecision = {
  ok: boolean
  /** 스모크 호출을 실행해야 하는가 */
  runSmoke: boolean
  /** `--skip-smoke`로 스모크를 생략하는가 */
  skipped: boolean
  /** 스모크가 필수인 실행인가(첫 배포, 모델 변경) */
  required: boolean
  reason: SmokeReason
  failure?: PlanFailure
}

/**
 * 스모크 필수 여부와 `--skip-smoke` 허용 여부를 정한다.
 *
 * - 첫 배포(스택 없음), 스택 존재를 알 수 없음(`deployedModelId`가 비어 있음), 모델 변경: 스모크 필수.
 *   `--skip-smoke`가 있으면 거부한다.
 * - 같은 모델 재배포: 기본은 스모크 실행. `--skip-smoke`가 명시된 때만 생략한다.
 * - 이 옵션은 스모크 호출에만 영향을 준다. 모델 메타데이터와 계정 접근 검증은 항상 수행한다.
 */
export function decideSmoke(
  deployedModelId: string | null | undefined,
  requestedModelId: string,
  skipFlag: boolean,
): SmokeDecision {
  const deployed = typeof deployedModelId === 'string' ? deployedModelId.trim() : ''
  const reason: SmokeReason =
    deployed === '' ? 'first_deploy' : deployed !== requestedModelId ? 'model_changed' : 'same_model'

  if (reason === 'same_model') {
    return { ok: true, runSmoke: !skipFlag, skipped: skipFlag, required: false, reason }
  }
  if (skipFlag) {
    const first = reason === 'first_deploy'
    return {
      ok: false,
      runSmoke: true,
      skipped: false,
      required: true,
      reason,
      failure: {
        code: first ? 'SKIP_SMOKE_REJECTED_FIRST_DEPLOY' : 'SKIP_SMOKE_REJECTED_MODEL_CHANGED',
        message: first
          ? '첫 배포(또는 배포된 스택을 확인할 수 없는 경우)에서는 --skip-smoke를 쓸 수 없습니다.'
          : '모델이 바뀌는 배포에서는 --skip-smoke를 쓸 수 없습니다.',
      },
    }
  }
  return { ok: true, runSmoke: true, skipped: false, required: true, reason }
}

/**
 * 판정 함수에 넘길 스모크 결과를 정한다. 스모크가 필수이거나 실행해야 하는 실행에서는
 * 결과가 없으면 'failed'이고 'skipped'가 될 수 없다.
 */
export function smokeResultFor(decision: SmokeDecision, outcome: 'passed' | 'failed' | null): SmokeResult {
  if (decision.ok && decision.skipped && !decision.runSmoke) return 'skipped'
  return outcome === 'passed' ? 'passed' : 'failed'
}

// ---------------------------------------------------------------------------
// 검증 증거
// ---------------------------------------------------------------------------

export const EVIDENCE_RELATIVE_PATH = '.aws-sam/model-verification.json'
export const EVIDENCE_MAX_AGE_MS = 30 * 60 * 1000
// 시계가 조금 어긋나도 허용하는 미래 시각 범위
const EVIDENCE_CLOCK_SKEW_MS = 60 * 1000

export const EVIDENCE_KEYS = [
  'version',
  'runId',
  'modelId',
  'region',
  'accountId',
  'metadataPassed',
  'availabilityPassed',
  'smokeResult',
  'timestamp',
] as const

export type EvidenceSmokeResult = 'passed' | 'skipped'

/** 자격 증명, 입력 원문, 오류 메시지를 담지 않는다. 키 집합이 고정되어 있다. */
export type VerificationEvidence = {
  version: 1
  runId: string
  modelId: string
  region: string
  accountId: string
  /** 모델 메타데이터 검증(단계 1) 통과 여부 */
  metadataPassed: boolean
  /** 계정별 접근 가능성 검증(단계 2) 통과 여부 */
  availabilityPassed: boolean
  smokeResult: EvidenceSmokeResult
  /** 생성 시각(ISO 8601, UTC) */
  timestamp: string
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const ACCOUNT_ID_PATTERN = /^[0-9]{12}$/
const ISO_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/

/** 증거 저장소. 파일 경로는 저장소 구현이 안다. */
export type EvidenceStore = {
  /** 파일이 없으면 null */
  read(): string | null
  write(text: string): void
  remove(): void
}

/** 실제 파일 저장소. AWS와 무관한 로컬 파일 입출력이다. */
export function createFileEvidenceStore(filePath: string): EvidenceStore {
  return {
    read() {
      try {
        return readFileSync(filePath, 'utf8')
      } catch {
        return null
      }
    },
    write(text) {
      mkdirSync(dirname(filePath), { recursive: true })
      writeFileSync(filePath, text, 'utf8')
    },
    remove() {
      rmSync(filePath, { force: true })
    },
  }
}

/**
 * 새 실행을 시작한다. 새 `runId`를 만들고 이전 실행이 남긴 증거 파일을 삭제한다(재사용하지 않는다).
 * 삭제에 실패하면 예외를 던져 배포를 중단한다.
 */
export function startRun(store: EvidenceStore, newRunId: () => string = randomUUID): string {
  store.remove()
  return newRunId()
}

/** 실행을 끝낼 때(성공과 실패 모두) 증거 파일을 삭제한다. 삭제 성공 여부를 돌려준다. */
export function endRun(store: EvidenceStore): boolean {
  try {
    store.remove()
    return true
  } catch {
    return false
  }
}

export type EvidenceInput = {
  runId: string
  modelId: string
  accountId: string
  smokeResult: EvidenceSmokeResult
  now: number
  region?: string
}

/**
 * 검증을 통과한 실행의 증거를 만든다. 단계 1과 2를 통과했을 때만 호출한다.
 * 스모크 결과는 `passed` 또는 `skipped`만 허용한다(실패한 실행은 증거를 남기지 않는다).
 */
export function buildEvidence(input: EvidenceInput): VerificationEvidence {
  return {
    version: 1,
    runId: input.runId,
    modelId: input.modelId,
    region: input.region ?? TARGET_REGION,
    accountId: input.accountId,
    metadataPassed: true,
    availabilityPassed: true,
    smokeResult: input.smokeResult,
    timestamp: new Date(input.now).toISOString(),
  }
}

export function writeEvidence(store: EvidenceStore, evidence: VerificationEvidence): void {
  // 키 순서를 고정해 기록한다.
  const ordered = Object.fromEntries(EVIDENCE_KEYS.map((key) => [key, evidence[key]]))
  store.write(`${JSON.stringify(ordered, null, 2)}\n`)
}

/** 형식을 엄격히 검사해 증거로 해석한다. 키 집합이 다르거나 값 형식이 틀리면 null이다. */
export function parseEvidence(value: unknown): VerificationEvidence | null {
  if (!isRecord(value)) return null
  const keys = Object.keys(value)
  if (keys.length !== EVIDENCE_KEYS.length || !EVIDENCE_KEYS.every((key) => Object.hasOwn(value, key))) return null

  const { version, runId, modelId, region, accountId, metadataPassed, availabilityPassed, smokeResult, timestamp } = value
  if (version !== 1) return null
  if (typeof runId !== 'string' || !UUID_PATTERN.test(runId)) return null
  if (typeof modelId !== 'string' || !isFoundationModelId(modelId)) return null
  if (typeof region !== 'string' || region === '') return null
  if (typeof accountId !== 'string' || !ACCOUNT_ID_PATTERN.test(accountId)) return null
  if (typeof metadataPassed !== 'boolean' || typeof availabilityPassed !== 'boolean') return null
  if (smokeResult !== 'passed' && smokeResult !== 'skipped') return null
  if (typeof timestamp !== 'string' || !ISO_UTC_PATTERN.test(timestamp) || Number.isNaN(Date.parse(timestamp))) {
    return null
  }
  return { version, runId, modelId, region, accountId, metadataPassed, availabilityPassed, smokeResult, timestamp }
}

/** 저장된 증거를 읽어 해석한다. 파일이 없거나 JSON이 아니거나 형식이 틀리면 null이다. */
export function readEvidence(store: EvidenceStore): VerificationEvidence | null {
  const text = store.read()
  if (text === null) return null
  try {
    return parseEvidence(JSON.parse(text))
  } catch {
    return null
  }
}

export type EvidenceRejection =
  | 'EVIDENCE_MISSING'
  | 'EVIDENCE_MALFORMED'
  | 'RUN_ID_MISMATCH'
  | 'MODEL_ID_MISMATCH'
  | 'REGION_MISMATCH'
  | 'ACCOUNT_MISMATCH'
  | 'CHECKS_NOT_PASSED'
  | 'SMOKE_NOT_EXECUTED'
  | 'SMOKE_SKIP_NOT_ALLOWED'
  | 'EVIDENCE_EXPIRED'
  | 'EVIDENCE_FROM_FUTURE'

export type EvidenceExpectation = {
  /** 현재 실행의 runId */
  runId: string
  /** 배포 파라미터로 넘길 모델 ID */
  modelId: string
  /** 배포 직전에 다시 조회한 호출자 계정 ID */
  accountId: string
  /** 이번 실행의 스모크 결정(decideSmoke) */
  smoke: SmokeDecision
  /** 현재 시각(밀리초) */
  now: number
  /** 배포 리전. 기본은 us-east-1 */
  region?: string
}

export type EvidenceCheck = { ok: boolean; reasons: EvidenceRejection[] }

/**
 * 배포 직전 증거 확인. 하나라도 어긋나면 거부하고 이유를 모두 돌려준다. 값은 출력하지 않는다.
 * 형식이 틀리면(`EVIDENCE_MALFORMED`) 다른 항목은 비교할 수 없으므로 그 이유만 돌려준다.
 */
export function checkEvidence(evidence: unknown, expected: EvidenceExpectation): EvidenceCheck {
  if (evidence === null || evidence === undefined) return { ok: false, reasons: ['EVIDENCE_MISSING'] }
  const parsed = parseEvidence(evidence)
  if (parsed === null) return { ok: false, reasons: ['EVIDENCE_MALFORMED'] }

  const reasons: EvidenceRejection[] = []
  const region = expected.region ?? TARGET_REGION

  if (parsed.runId !== expected.runId) reasons.push('RUN_ID_MISMATCH')
  if (parsed.modelId !== expected.modelId) reasons.push('MODEL_ID_MISMATCH')
  if (parsed.region !== TARGET_REGION || parsed.region !== region) reasons.push('REGION_MISMATCH')
  if (parsed.accountId !== expected.accountId) reasons.push('ACCOUNT_MISMATCH')
  if (!parsed.metadataPassed || !parsed.availabilityPassed) reasons.push('CHECKS_NOT_PASSED')

  if (!expected.smoke.ok) {
    reasons.push('SMOKE_SKIP_NOT_ALLOWED')
  } else if (expected.smoke.runSmoke) {
    // 스모크를 실행해야 하는 실행은 실행해서 통과한 증거만 받는다.
    if (parsed.smokeResult !== 'passed') reasons.push('SMOKE_NOT_EXECUTED')
  } else if (parsed.smokeResult !== 'skipped') {
    reasons.push('SMOKE_NOT_EXECUTED')
  }

  const created = Date.parse(parsed.timestamp)
  if (expected.now - created > EVIDENCE_MAX_AGE_MS) reasons.push('EVIDENCE_EXPIRED')
  if (created - expected.now > EVIDENCE_CLOCK_SKEW_MS) reasons.push('EVIDENCE_FROM_FUTURE')

  return { ok: reasons.length === 0, reasons }
}
