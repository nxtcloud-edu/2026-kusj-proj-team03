import { describe, expect, it } from 'vitest'
import {
  foundationModelArn,
  isFoundationModelId,
  MODEL_ID_ALLOWED_PATTERN,
} from '../../shared/modelId'

const accepted = ['amazon.nova-lite-v1:0', 'anthropic.claude-3-haiku-20240307-v1:0', 'amazon.nova-pro-v1']
const rejected = [
  'us.amazon.nova-lite-v1:0',
  'global.amazon.nova-lite-v1:0',
  'eu.amazon.nova-lite-v1:0',
  'us-gov.amazon.nova-lite-v1:0',
  'arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0',
  'amazon/nova-lite',
  '',
  'nova',
  'Amazon.nova-lite-v1:0',
  'amazon.nova-lite-v1:',
  '-amazon.nova',
]

describe('modelId', () => {
  it('accepts foundation model ids', () => {
    for (const id of accepted) expect(isFoundationModelId(id)).toBe(true)
  })

  it('rejects inference profile ids, ARNs, and malformed ids', () => {
    for (const id of rejected) expect(isFoundationModelId(id)).toBe(false)
  })

  it('builds the us-east-1 foundation model ARN', () => {
    expect(foundationModelArn('amazon.nova-lite-v1:0')).toBe(
      'arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0',
    )
  })

  it('throws for invalid ids', () => {
    expect(() => foundationModelArn('us.amazon.nova-lite-v1:0')).toThrow()
  })

  it('allowed pattern agrees with isFoundationModelId on the examples', () => {
    const re = new RegExp(MODEL_ID_ALLOWED_PATTERN)
    for (const id of [...accepted, ...rejected]) {
      expect(re.test(id)).toBe(isFoundationModelId(id))
    }
  })
})
