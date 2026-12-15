export const DEFAULT_RETRY_AFTER_SECONDS = 15
export const MAX_RETRY_AFTER_SECONDS = 120

export function parseRetryAfter(header: string | null | undefined): number {
  if (typeof header !== 'string' || !/^[0-9]+$/.test(header)) {
    return DEFAULT_RETRY_AFTER_SECONDS
  }
  const value = Number(header)
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_RETRY_AFTER_SECONDS) {
    return DEFAULT_RETRY_AFTER_SECONDS
  }
  return value
}
