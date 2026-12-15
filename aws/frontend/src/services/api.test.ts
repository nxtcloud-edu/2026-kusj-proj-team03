import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from './api';

afterEach(() => vi.unstubAllGlobals());

const ok = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('api', () => {
  it('VITE_SERVER_URL을 앞에 붙여 올바른 경로와 본문으로 호출한다', async () => {
    const f = vi.fn(async () => ok(202, { ai_status: 'pending' }));
    vi.stubGlobal('fetch', f);
    await api.requestAnalysis('gemini', 'abcd1234', 'sid-1');
    await api.requestAnalysis('nova', 'abcd1234', 'sid-1');
    const calls = f.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).toBe('http://api.test/gemini-readings');
    expect(calls[1]![0]).toBe('http://api.test/nova-readings');
    expect(calls[0]![1].method).toBe('POST');
    expect(JSON.parse(calls[0]![1].body as string)).toEqual({ shareId: 'abcd1234', sid: 'sid-1' });
    expect((calls[0]![1].headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('상태 조회는 GET이고 본문이 없다', async () => {
    const f = vi.fn(async () => ok(200, { ai_status: 'processing' }));
    vi.stubGlobal('fetch', f);
    await api.getStatus('abcd1234');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://api.test/readings/abcd1234/status');
    expect(init.method).toBeUndefined();
    expect(init.body).toBeUndefined();
  });

  it('서버 오류 응답은 상태 코드, 코드, 메시지를 담은 ApiError로 바꾼다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ok(410, { error: { code: 'session_expired', message: '세션이 만료되었습니다.' } })));
    const e = await api.quizNext('x').catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 410, code: 'session_expired', message: '세션이 만료되었습니다.' });
  });

  it('JSON이 아닌 오류 응답에도 기본 메시지를 준다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>bad gateway</html>', { status: 502 })));
    const e = await api.health().catch((x) => x);
    expect(e).toMatchObject({ status: 502 });
    expect(e.message).toContain('502');
  });

  it('네트워크 오류는 status 0, code network', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }));
    const e = await api.health().catch((x) => x);
    expect(e).toMatchObject({ status: 0, code: 'network' });
  });

  it('결과 ID는 URL 인코딩된다', async () => {
    const f = vi.fn(async () => ok(200, {}));
    vi.stubGlobal('fetch', f);
    await api.getReading('a/b?c');
    expect((f.mock.calls[0] as unknown as [string])[0]).toBe('http://api.test/readings/a%2Fb%3Fc');
  });
});

it('클래식 세션은 URL에 붙지 않고 헤더로만 전달된다',async()=>{
  const f=vi.fn(async (_url:string,_opts:RequestInit)=>ok(200,{}));
  vi.stubGlobal('fetch',f);
  await api.getStatus('abcd1234','secret-session');
  const [url,opts]=f.mock.calls[0]!;
  expect(url).not.toContain('secret-session');
  expect(opts.headers).toMatchObject({'X-Reading-Session':'secret-session'});
});
