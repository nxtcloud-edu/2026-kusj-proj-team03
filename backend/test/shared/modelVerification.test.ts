import { describe, expect, it } from 'vitest'
import {
  evaluateModelVerification,
  type ModelAvailabilityInput,
  type ModelMetadataInput,
  type SmokeResult,
  type VerificationFailure,
} from '../../shared/modelVerification'

const GOOD_ID = 'amazon.nova-lite-v1:0'
const BAD_ID = 'us.amazon.nova-lite-v1:0'

const idCases: [string, VerificationFailure[]][] = [
  [GOOD_ID, []],
  [BAD_ID, ['MODEL_ID_FORMAT']],
]

const inferenceCases: [string[], VerificationFailure[]][] = [
  [['ON_DEMAND'], []],
  [['ON_DEMAND', 'INFERENCE_PROFILE'], []],
  [['INFERENCE_PROFILE'], ['NOT_ON_DEMAND']],
  [[], ['NOT_ON_DEMAND']],
]
const modalityCases: [string[], VerificationFailure[]][] = [
  [['TEXT'], []],
  [['TEXT', 'IMAGE'], []],
  [['IMAGE'], ['NO_TEXT_OUTPUT']],
  [[], ['NO_TEXT_OUTPUT']],
]
const lifecycleCases: [string, VerificationFailure[]][] = [
  ['ACTIVE', []],
  ['LEGACY', ['LIFECYCLE_NOT_ACTIVE']],
  ['', ['LIFECYCLE_NOT_ACTIVE']],
]
const metadataCases: [ModelMetadataInput | null, VerificationFailure[]][] = [
  [null, ['CHECK_CALL_FAILED']],
]
for (const [inferenceTypes, f1] of inferenceCases) {
  for (const [outputModalities, f2] of modalityCases) {
    for (const [lifecycleStatus, f3] of lifecycleCases) {
      metadataCases.push([{ inferenceTypes, outputModalities, lifecycleStatus }, [...f1, ...f2, ...f3]])
    }
  }
}

const region: [string, VerificationFailure[]][] = [
  ['AVAILABLE', []],
  ['NOT_AVAILABLE', ['REGION_UNAVAILABLE']],
]
const authorization: [string, VerificationFailure[]][] = [
  ['AUTHORIZED', []],
  ['NOT_AUTHORIZED', ['NOT_AUTHORIZED']],
  ['UNKNOWN', ['NOT_AUTHORIZED']],
]
const entitlement: [string, VerificationFailure[]][] = [
  ['AVAILABLE', []],
  ['NOT_AVAILABLE', ['ENTITLEMENT_UNAVAILABLE']],
]
const agreement: [string, string | undefined, VerificationFailure[]][] = [
  ['AVAILABLE', undefined, []],
  ['AVAILABLE', 'some error', ['AGREEMENT_UNAVAILABLE']],
  ['PENDING', undefined, ['AGREEMENT_UNAVAILABLE']],
  ['ERROR', 'some error', ['AGREEMENT_UNAVAILABLE']],
]
const availabilityCases: [ModelAvailabilityInput | null, VerificationFailure[]][] = [
  [null, ['CHECK_CALL_FAILED']],
]
for (const [r, f1] of region) {
  for (const [a, f2] of authorization) {
    for (const [e, f3] of entitlement) {
      for (const [g, agreementError, f4] of agreement) {
        const value: ModelAvailabilityInput = { region: r, authorization: a, entitlement: e, agreement: g }
        if (agreementError !== undefined) value.agreementError = agreementError
        availabilityCases.push([value, [...f1, ...f2, ...f3, ...f4]])
      }
    }
  }
}

const smokeCases: [SmokeResult, VerificationFailure[]][] = [
  ['passed', []],
  ['skipped', []],
  ['failed', ['SMOKE_FAILED']],
]

describe('evaluateModelVerification', () => {
  it('enumerates every input combination', () => {
    let count = 0
    for (const [modelId, f0] of idCases) {
      for (const [metadata, f1] of metadataCases) {
        for (const [availability, f2] of availabilityCases) {
          for (const [smoke, f3] of smokeCases) {
            const result = evaluateModelVerification({ modelId, metadata, availability, smoke })
            const expected = new Set<VerificationFailure>([...f0, ...f1, ...f2, ...f3])
            expect(new Set(result.failures)).toEqual(expected)
            expect(result.failures.length).toBe(expected.size)
            expect(result.ok).toBe(result.failures.length === 0)
            count++
          }
        }
      }
    }
    expect(count).toBe(idCases.length * metadataCases.length * availabilityCases.length * smokeCases.length)
  })

  it('passes a fully valid input', () => {
    const result = evaluateModelVerification({
      modelId: GOOD_ID,
      metadata: { inferenceTypes: ['ON_DEMAND'], outputModalities: ['TEXT'], lifecycleStatus: 'ACTIVE' },
      availability: { region: 'AVAILABLE', authorization: 'AUTHORIZED', entitlement: 'AVAILABLE', agreement: 'AVAILABLE' },
      smoke: 'passed',
    })
    expect(result).toEqual({ ok: true, failures: [] })
  })

  it('reports CHECK_CALL_FAILED once when both calls failed', () => {
    const result = evaluateModelVerification({ modelId: GOOD_ID, metadata: null, availability: null, smoke: 'skipped' })
    expect(result).toEqual({ ok: false, failures: ['CHECK_CALL_FAILED'] })
  })
})
