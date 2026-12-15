// 환경변수 읽기와 검증. 비밀값(DB 비밀번호)은 운영에서 Secrets Manager로부터 가져온다.
import 'dotenv/config';

export type InvokeMode = 'sdk' | 'url';
export type UrlAuth = 'iam' | 'none';

const env = process.env;
const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

function oneOf<T extends string>(name: string, value: string | undefined, allowed: readonly T[], fallback: T): T {
  const v = (value ?? fallback) as T;
  if (!allowed.includes(v)) throw new Error(`${name}는 ${allowed.join(' | ')} 중 하나여야 합니다. (현재: ${value})`);
  return v;
}

export interface AppConfig {
  port: number;
  nodeEnv: string;
  corsOrigins: string[];
  originVerifySecret?: string;
  trustProxy: number;
  sessionTtlSeconds: number;
  db: { host: string; port: number; user?: string; password?: string; database: string; secretArn?: string; ssl?: 'rds'; connectionLimit: number };
  ai: {
    invokeMode: InvokeMode;
    urlAuth: UrlAuth;
    region?: string;
    geminiFunctionName?: string;
    novaFunctionName?: string;
    geminiFunctionUrl?: string;
    novaFunctionUrl?: string;
    staleSeconds: number;
    rateLimitPerMinute: number;
  };
}

export function loadConfig(): AppConfig {
  if (env.NODE_ENV === 'production' && env.LAMBDA_INVOKE_MODE === 'url' && env.LAMBDA_URL_AUTH === 'none') {
    throw new Error('운영 환경의 Lambda URL에는 IAM 서명이 필요합니다.');
  }
  return {
    port: num(env.PORT, 3000),
    nodeEnv: env.NODE_ENV ?? 'development',
    corsOrigins: list(env.CORS_ORIGINS ?? 'http://localhost:5173'),
    originVerifySecret: env.ORIGIN_VERIFY_SECRET || undefined,
    trustProxy: num(env.TRUST_PROXY_HOPS, 0),
    sessionTtlSeconds: num(env.SESSION_TTL_SECONDS, 3600),
    db: {
      host: env.DB_HOST ?? '127.0.0.1',
      port: num(env.DB_PORT, 3306),
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      database: env.DB_NAME ?? 'tarotapp',
      secretArn: env.DB_SECRET_ARN || undefined,
      ssl: env.DB_SSL === 'rds' ? 'rds' : undefined,
      connectionLimit: num(env.DB_CONNECTION_LIMIT, 10),
    },
    ai: {
      invokeMode: oneOf('LAMBDA_INVOKE_MODE', env.LAMBDA_INVOKE_MODE, ['sdk', 'url'] as const, 'sdk'),
      urlAuth: oneOf('LAMBDA_URL_AUTH', env.LAMBDA_URL_AUTH, ['iam', 'none'] as const, 'iam'),
      region: env.AWS_REGION || undefined,
      geminiFunctionName: env.GEMINI_FUNCTION_NAME || undefined,
      novaFunctionName: env.NOVA_FUNCTION_NAME || undefined,
      geminiFunctionUrl: env.GEMINI_FUNCTION_URL || undefined,
      novaFunctionUrl: env.NOVA_FUNCTION_URL || undefined,
      // pending/processing 상태가 이 시간 넘게 바뀌지 않으면 실패로 보고 재요청을 허용한다.
      staleSeconds: num(env.AI_STALE_SECONDS, 120),
      rateLimitPerMinute: num(env.AI_RATE_LIMIT_PER_MINUTE, 10),
    },
  };
}
