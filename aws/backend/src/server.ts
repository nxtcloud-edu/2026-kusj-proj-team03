import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './database/pool.js';
import { ReadingsRepository } from './database/readingsRepository.js';
import { SessionsRepository } from './database/sessionsRepository.js';
import { logger } from './logger.js';
import { createInvoker } from './services/lambdaInvoker.js';

const config = loadConfig();
const pool = await createPool(config);
const app = createApp({
  config,
  readings: new ReadingsRepository(pool),
  sessions: new SessionsRepository(pool),
  invoker: createInvoker(config.ai),
});

async function listener() {
  const arn = process.env.ORIGIN_TLS_SECRET_ARN;
  if (!arn) return (await import('node:http')).createServer(app);
  const { GetSecretValueCommand, SecretsManagerClient } = await import('@aws-sdk/client-secrets-manager');
  const client = new SecretsManagerClient({region:config.ai.region});
  try {
    const value = await client.send(new GetSecretValueCommand({SecretId:arn}));
    const {key,cert} = JSON.parse(value.SecretString || '{}');
    if (!key || !cert) throw new Error('오리진 인증서 체인과 키가 필요합니다.');
    return (await import('node:https')).createServer({cert,key,minVersion:'TLSv1.2'}, app);
  } finally { client.destroy(); }
}

const server = (await listener()).listen(config.port, process.env.BIND_HOST || '0.0.0.0', () => {
  logger.info('server_started', { port: config.port, invokeMode: config.ai.invokeMode, urlAuth: config.ai.urlAuth, env: config.nodeEnv });
});

// systemd stop / 배포 재시작 시 진행 중인 요청을 마치고 종료
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    logger.info('shutdown', { signal: sig });
    server.close(() => void pool.end().finally(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
