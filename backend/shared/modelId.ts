const REGION_PREFIXES = ['us', 'us-gov', 'eu', 'apac', 'jp', 'au', 'ca', 'global'] as const

const MODEL_ID_SHAPE = /^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9.-]*(:[0-9]+)?$/

// CloudFormation AllowedPattern 으로 쓸 수 있는 정규식 원문. isFoundationModelId와 같은 규칙이다.
export const MODEL_ID_ALLOWED_PATTERN =
  '^(?!(us|us-gov|eu|apac|jp|au|ca|global)\\.)(?!arn:)[a-z0-9][a-z0-9-]*\\.[a-z0-9][a-z0-9.-]*(:[0-9]+)?$'

export function isFoundationModelId(id: string): boolean {
  if (id.startsWith('arn:')) return false
  if (id.includes('/')) return false
  const firstToken = id.split('.')[0]
  if ((REGION_PREFIXES as readonly string[]).includes(firstToken)) return false
  return MODEL_ID_SHAPE.test(id)
}

export function foundationModelArn(id: string): string {
  if (!isFoundationModelId(id)) {
    throw new Error(`Invalid foundation model id: ${id}`)
  }
  return `arn:aws:bedrock:us-east-1::foundation-model/${id}`
}
