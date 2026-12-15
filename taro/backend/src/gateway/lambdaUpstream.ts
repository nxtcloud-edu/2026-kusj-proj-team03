import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda'
import type { Upstream, UpstreamResponse } from './createGateway'

/**
 * Lambda(Nova 리포트 함수)를 IAM 인증된 `Invoke` API로 부른다. 공개 Function URL을 거치지 않는다.
 * 이벤트는 Function URL 요청(payload v2)과 같은 모양이라 Lambda 코드는 어느 경로로 불려도 같게 동작한다.
 * 오류는 이름만 가진 오류로 바꿔 던진다(요청, 응답, 메시지를 담지 않는다).
 */

export type LambdaLike = { send(command: InvokeCommand, options?: { abortSignal?: AbortSignal }): Promise<{ FunctionError?: string; Payload?: Uint8Array }> }

function named(name: string): Error {
  const e = new Error(name)
  e.name = name
  return e
}

export function createLambdaUpstream(options: { functionName: string; region?: string; client?: LambdaLike }): Upstream {
  const client: LambdaLike = options.client ?? new LambdaClient({ region: options.region ?? 'us-east-1', maxAttempts: 1 })
  return async function invoke(req, signal): Promise<UpstreamResponse> {
    const event = {
      version: '2.0',
      headers: { 'content-type': req.contentType },
      body: req.body,
      isBase64Encoded: false,
      requestContext: { http: { method: 'POST' } },
    }
    let output
    try {
      output = await client.send(
        new InvokeCommand({
          FunctionName: options.functionName,
          InvocationType: 'RequestResponse',
          Payload: new TextEncoder().encode(JSON.stringify(event)),
        }),
        { abortSignal: signal },
      )
    } catch (error) {
      const name = typeof error === 'object' && error !== null && typeof (error as { name?: unknown }).name === 'string' ? (error as { name: string }).name : 'UnknownError'
      throw named(name)
    }
    if (output.FunctionError) throw named('LambdaFunctionError')
    let parsed: unknown
    try {
      parsed = JSON.parse(new TextDecoder().decode(output.Payload ?? new Uint8Array()))
    } catch {
      throw named('LambdaInvalidPayload')
    }
    const r = parsed as { statusCode?: unknown; headers?: unknown; body?: unknown }
    if (typeof r?.statusCode !== 'number' || typeof r.body !== 'string') throw named('LambdaInvalidPayload')
    const headers: Record<string, string> = {}
    if (typeof r.headers === 'object' && r.headers !== null) {
      for (const [k, v] of Object.entries(r.headers)) if (typeof v === 'string') headers[k.toLowerCase()] = v
    }
    return { status: r.statusCode, headers, body: r.body }
  }
}
