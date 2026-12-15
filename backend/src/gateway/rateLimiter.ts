/**
 * 고정 창 요청 제한. 키(클라이언트 주소)마다 창 안의 요청 수를 센다. 메모리에만 있으며 서버를 재시작하면 초기화된다.
 * 키 목록이 무한히 커지지 않도록 만료된 항목을 정리하고, 상한을 넘으면 가장 오래된 항목부터 지운다.
 */

export type RateLimitConfig = { limit: number; windowMs: number; maxKeys?: number }

export type RateDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number }

export type RateLimiter = { check(key: string): RateDecision }

export function createRateLimiter(config: RateLimitConfig, now: () => number = Date.now): RateLimiter {
  if (!Number.isInteger(config.limit) || config.limit < 1) throw new Error('invalid limit')
  if (!Number.isInteger(config.windowMs) || config.windowMs < 1) throw new Error('invalid window')
  const maxKeys = config.maxKeys ?? 10_000
  const windows = new Map<string, { start: number; count: number }>()

  function prune(t: number) {
    for (const [key, w] of windows) if (t - w.start >= config.windowMs) windows.delete(key)
    // 그래도 많으면 삽입 순서가 오래된 것부터 지운다
    while (windows.size > maxKeys) {
      const oldest = windows.keys().next().value
      if (oldest === undefined) break
      windows.delete(oldest)
    }
  }

  return {
    check(key) {
      const t = now()
      if (windows.size >= maxKeys) prune(t)
      const w = windows.get(key)
      if (!w || t - w.start >= config.windowMs) {
        windows.delete(key)
        windows.set(key, { start: t, count: 1 })
        return { allowed: true }
      }
      if (w.count < config.limit) {
        w.count += 1
        return { allowed: true }
      }
      const remainingMs = config.windowMs - (t - w.start)
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.min(120, Math.ceil(remainingMs / 1000))) }
    },
  }
}
