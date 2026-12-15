import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createInvoker, SdkInvoker, UrlInvoker } from '../src/services/lambdaInvoker.js';

const job = { readingId: 7, requestId: '6f1c1a8e-2a4b-4c3d-9e8f-0a1b2c3d4e5f', aiType: 'gemini' as const };
const baseAi = () => ({ ...loadConfig().ai, region: 'us-east-1' });

describe('UrlInvoker', () => {
  it('서명 전에 외부 도메인과 리전이 다른 URL, 평문 HTTP를 거부한다', async () => {
    for (const geminiFunctionUrl of ['https://example.org/', 'http://a.lambda-url.us-east-1.on.aws/', 'https://a.lambda-url.eu-west-1.on.aws/', 'https://a.lambda-url.us-east-1.on.aws/?query=yes']) {
      const fetchMock = vi.fn();
      const inv = new UrlInvoker({...baseAi(), urlAuth: 'iam', geminiFunctionUrl}, fetchMock);
      await expect(inv.dispatch(job)).rejects.toThrow(/리전/);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });
  it('인증 없음(로컬): JSON 본문으로 POST하고 응답을 기다리지 않는다', async () => {
    let resolveFetch!: (r: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((r) => (resolveFetch = r)));
    const inv = new UrlInvoker({ ...baseAi(), urlAuth: 'none', geminiFunctionUrl: 'http://localhost:9001/' }, fetchMock as unknown as typeof fetch);
    await inv.dispatch(job); // fetch가 끝나지 않아도 반환된다
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('http://localhost:9001/');
    expect(JSON.parse(init.body as string)).toEqual({ readingId: 7, requestId: job.requestId });
    resolveFetch(new Response('{}', { status: 200 }));
  });

  it('IAM 인증: SigV4 Authorization 헤더를 붙인다', async () => {
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'AKIDEXAMPLE');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY');
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    const inv = new UrlInvoker({ ...baseAi(), urlAuth: 'iam', geminiFunctionUrl: 'https://abc123.lambda-url.us-east-1.on.aws/' }, fetchMock as unknown as typeof fetch);
    await inv.dispatch(job);
    const headers = (fetchMock.mock.calls[0] as unknown as [URL, RequestInit])[1].headers as Record<string, string>;
    expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/us-east-1\/lambda\/aws4_request/);
    expect(headers['x-amz-content-sha256'] ?? headers['x-amz-date']).toBeTruthy();
    vi.unstubAllEnvs();
  });

  it('HTTP 오류나 연결 실패는 onLateFailure로 알린다', async () => {
    const onFail = vi.fn();
    const inv = new UrlInvoker({ ...baseAi(), urlAuth: 'none', novaFunctionUrl: 'http://x/' }, (async () => new Response('denied', { status: 403 })) as unknown as typeof fetch);
    await inv.dispatch({ ...job, aiType: 'nova' }, onFail);
    await vi.waitFor(() => expect(onFail).toHaveBeenCalledWith('AI Lambda 호출 실패(HTTP 403)'));

    const onFail2 = vi.fn();
    const inv2 = new UrlInvoker({ ...baseAi(), urlAuth: 'none', novaFunctionUrl: 'http://x/' }, (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    await inv2.dispatch({ ...job, aiType: 'nova' }, onFail2);
    await vi.waitFor(() => expect(onFail2).toHaveBeenCalledWith('AI Lambda에 연결하지 못했습니다.'));
  });

  it('URL이 없으면 접수 단계에서 오류', async () => {
    await expect(new UrlInvoker({ ...baseAi(), geminiFunctionUrl: undefined }).dispatch(job)).rejects.toThrow('Function URL');
  });
});

describe('SdkInvoker', () => {
  it('함수 이름이 없으면 오류', async () => {
    await expect(new SdkInvoker({ ...baseAi(), geminiFunctionName: undefined }).dispatch(job)).rejects.toThrow('함수 이름');
  });

  it('InvocationType=Event로 호출한다', async () => {
    const inv = new SdkInvoker({ ...baseAi(), novaFunctionName: 'tarot-gg-nova' });
    const send = vi.fn(async () => ({ StatusCode: 202 }));
    (inv as unknown as { client: { send: typeof send } }).client = { send };
    await inv.dispatch({ ...job, aiType: 'nova' });
    const cmd = (send.mock.calls[0] as unknown as [{ input: Record<string, unknown> }])[0].input;
    expect(cmd).toMatchObject({ FunctionName: 'tarot-gg-nova', InvocationType: 'Event' });
    expect(JSON.parse(Buffer.from(cmd.Payload as Uint8Array).toString())).toEqual({ readingId: 7, requestId: job.requestId });
  });

  it('LAMBDA_INVOKE_MODE에 따라 구현을 고른다', () => {
    expect(createInvoker({ ...baseAi(), invokeMode: 'sdk' })).toBeInstanceOf(SdkInvoker);
    expect(createInvoker({ ...baseAi(), invokeMode: 'url' })).toBeInstanceOf(UrlInvoker);
  });
});
