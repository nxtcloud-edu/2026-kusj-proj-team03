import { isFoundationModelId } from './modelId'

export type VerificationFailure =
  | 'MODEL_ID_FORMAT'
  | 'NOT_ON_DEMAND'
  | 'NO_TEXT_OUTPUT'
  | 'LIFECYCLE_NOT_ACTIVE'
  | 'REGION_UNAVAILABLE'
  | 'NOT_AUTHORIZED'
  | 'ENTITLEMENT_UNAVAILABLE'
  | 'AGREEMENT_UNAVAILABLE'
  | 'CHECK_CALL_FAILED'
  | 'SMOKE_FAILED'

export interface ModelMetadataInput {
  inferenceTypes: string[]
  outputModalities: string[]
  lifecycleStatus: string
}

export interface ModelAvailabilityInput {
  region: string
  authorization: string
  entitlement: string
  agreement: string
  agreementError?: string
}

export type SmokeResult = 'passed' | 'failed' | 'skipped'

export interface ModelVerificationInput {
  modelId: string
  metadata: ModelMetadataInput | null
  availability: ModelAvailabilityInput | null
  smoke: SmokeResult
}

export interface ModelVerificationResult {
  ok: boolean
  failures: VerificationFailure[]
}

// 순수 판정 함수. 스모크 'skipped'는 실패로 보지 않는다(허용 여부는 decideSmoke가 정한다).
export function evaluateModelVerification(input: ModelVerificationInput): ModelVerificationResult {
  const failures = new Set<VerificationFailure>()

  if (!isFoundationModelId(input.modelId)) failures.add('MODEL_ID_FORMAT')

  const { metadata, availability } = input
  if (metadata === null) {
    failures.add('CHECK_CALL_FAILED')
  } else {
    if (!metadata.inferenceTypes.includes('ON_DEMAND')) failures.add('NOT_ON_DEMAND')
    if (!metadata.outputModalities.includes('TEXT')) failures.add('NO_TEXT_OUTPUT')
    if (metadata.lifecycleStatus !== 'ACTIVE') failures.add('LIFECYCLE_NOT_ACTIVE')
  }

  if (availability === null) {
    failures.add('CHECK_CALL_FAILED')
  } else {
    if (availability.region !== 'AVAILABLE') failures.add('REGION_UNAVAILABLE')
    if (availability.authorization !== 'AUTHORIZED') failures.add('NOT_AUTHORIZED')
    if (availability.entitlement !== 'AVAILABLE') failures.add('ENTITLEMENT_UNAVAILABLE')
    if (availability.agreement !== 'AVAILABLE' || availability.agreementError !== undefined) {
      failures.add('AGREEMENT_UNAVAILABLE')
    }
  }

  if (input.smoke === 'failed') failures.add('SMOKE_FAILED')

  const list = [...failures]
  return { ok: list.length === 0, failures: list }
}
