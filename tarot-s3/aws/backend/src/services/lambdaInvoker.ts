// AI 모델별 Lambda 호출. EC2는 AI 모델을 직접 부르지 않고 Lambda에 작업만 넘긴다.
//  - sdk : AWS SDK Invoke(InvocationType=Event). Lambda가 접수하면 바로 반환된다(기본값).
//  - url : Lambda Function URL로 POST. 운영에서는 IAM 인증(SigV4 서명), 로컬에서는 인증 없이 에뮬레이터 호출.
//          Function URL은 동기 호출이라 응답을 기다리지 않고 백그라운드에서 처리한다.
import type { AppConfig } from '../config.js';
import type { AiType } from '../database/readingsRepository.js';
import { logger } from '../logger.js';

export interface AnalysisJob {
  readingId: number;
  requestId: string;
  aiType: AiType;
}

export interface LambdaInvoker {
  /**
   * 작업 접수까지만 기다린다. 접수에 실패하면 예외를 던진다.
   * onLateFailure: 접수 뒤 백그라운드에서 실패를 알게 된 경우(Function URL 모드) 호출된다.
   */
  dispatch(job: AnalysisJob, onLateFailure?: (message: string) => void): Promise<void>;
}

export class InvokeError extends Error {}

export class SdkInvoker implements LambdaInvoker {
  private client?: import('@aws-sdk/client-lambda').LambdaClient;
  constructor(private readonly cfg: AppConfig['ai']) {}

  async dispatch(job: AnalysisJob): Promise<void> {
    const fn = job.aiType === 'gemini' ? this.cfg.geminiFunctionName : this.cfg.novaFunctionName;
    if (!fn) throw new InvokeError(`${job.aiType} Lambda 함수 이름이 설정되지 않았습니다.`);
    const { LambdaClient, InvokeCommand } = await import('@aws-sdk/client-lambda');
    this.client ??= new LambdaClient({ region: this.cfg.region });
    const res = await this.client.send(
      new InvokeCommand({
        FunctionName: fn,
        InvocationType: 'Event', // 비동기: 202 Accepted
        Payload: Buffer.from(JSON.stringify({ readingId: job.readingId, requestId: job.requestId })),
      }),
    );
    if (res.StatusCode !== 202) throw new InvokeError(`Lambda 비동기 호출 상태 코드 ${res.StatusCode}`);
  }
}

type Fetch = typeof fetch;

export class UrlInvoker implements LambdaInvoker {
  constructor(
    private readonly cfg: AppConfig['ai'],
    private readonly fetchImpl: Fetch = fetch,
    private readonly timeoutMs = 35_000, // Lambda Timeout(30초)보다 조금 길게
  ) {}

  private async sign(url: URL, body: string): Promise<Record<string, string>> {
    const [{ SignatureV4 }, { Sha256 }, { HttpRequest }, { defaultProvider }] = await Promise.all([
      import('@smithy/signature-v4'),
      import('@aws-crypto/sha256-js'),
      import('@smithy/protocol-http'),
      import('@aws-sdk/credential-provider-node'),
    ]);
    if (!this.cfg.region) throw new InvokeError('AWS_REGION이 필요합니다(Function URL IAM 서명).');
    const signer = new SignatureV4({ service: 'lambda', region: this.cfg.region, credentials: defaultProvider(), sha256: Sha256 });
    const req = new HttpRequest({
      method: 'POST',
      protocol: url.protocol,
      hostname: url.hostname,
      path: url.pathname,
      headers: { host: url.host, 'content-type': 'application/json' },
      body,
    });
    const signed = await signer.sign(req);
    return signed.headers as Record<string, string>;
  }

  async dispatch(job: AnalysisJob, onLateFailure: (message: string) => void = () => {}): Promise<void> {
    const target = job.aiType === 'gemini' ? this.cfg.geminiFunctionUrl : this.cfg.novaFunctionUrl;
    if (!target) throw new InvokeError(`${job.aiType} Function URL이 설정되지 않았습니다.`);
    const url = new URL(target);
    if (this.cfg.urlAuth === 'iam' && (
      !this.cfg.region || url.protocol !== 'https:' || url.port || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash ||
      !/^[a-z0-9]+$/.test(url.hostname.split('.')[0]!) ||
      url.hostname.split('.').slice(1).join('.') !== 'lambda-url.' + this.cfg.region + '.on.aws'
    )) throw new InvokeError('Lambda URL의 리전과 HTTPS 주소를 확인하세요.');
    const body = JSON.stringify({ readingId: job.readingId, requestId: job.requestId });
    const headers = this.cfg.urlAuth === 'iam' ? await this.sign(url, body) : { 'content-type': 'application/json' };

    // 응답(분석 완료)까지 기다리지 않는다. 결과는 Lambda가 DB에 직접 저장한다.
    void this.fetchImpl(url, { method: 'POST', redirect: 'error', headers, body, signal: AbortSignal.timeout(this.timeoutMs) })
      .then(async (res) => {
        if (res.ok) {
          logger.info('function_url_done', { ...job, status: res.status });
          return;
        }
        logger.warn('function_url_error', { ...job, status: res.status });
        onLateFailure(`AI Lambda 호출 실패(HTTP ${res.status})`);
      })
      .catch((err: Error) => {
        logger.warn('function_url_failed', { ...job, error: err.name });
        // 시간 초과는 Lambda가 아직 처리 중일 수 있으므로 실패로 바꾸지 않는다(상태 조회의 만료 처리에 맡김).
        if (err.name !== 'TimeoutError') onLateFailure('AI Lambda에 연결하지 못했습니다.');
      });
  }
}

export function createInvoker(cfg: AppConfig['ai']): LambdaInvoker {
  return cfg.invokeMode === 'url' ? new UrlInvoker(cfg) : new SdkInvoker(cfg);
}
