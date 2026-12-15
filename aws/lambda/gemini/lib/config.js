import rdsProfiles from 'aws-ssl-profiles';
// 환경변수와 Secrets Manager에서 설정을 읽는다. 결과는 콜드 스타트 이후 재사용한다.
let secretsClient;
const cache = new Map();

async function getSecret(arn) {
  if (cache.has(arn)) return cache.get(arn);
  // Lambda Node.js 런타임에는 AWS SDK v3가 들어 있다(ZIP에 포함하지 않음).
  const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
  secretsClient ??= new SecretsManagerClient({});
  const res = await secretsClient.send(new GetSecretValueCommand({ SecretId: arn }));
  const raw = res.SecretString ?? '';
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    value = raw;
  }
  cache.set(arn, value);
  return value;
}

export async function getDbConfig() {
  let user = process.env.DB_USER;
  let password = process.env.DB_PASSWORD;
  if (process.env.DB_SECRET_ARN) {
    const s = await getSecret(process.env.DB_SECRET_ARN);
    user = s.username ?? user;
    password = s.password ?? password;
  }
  if (!process.env.DB_HOST || !user) throw new Error('DB 설정이 없습니다(DB_HOST, DB_USER 또는 DB_SECRET_ARN).');
  return {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user,
    password,
    database: process.env.DB_NAME || 'tarotapp',
    // DB_SSL=rds: mysql2에 내장된 Amazon RDS CA 번들로 인증서를 검증한다.
    ssl: process.env.DB_SSL === 'rds' ? { ca: rdsProfiles.ca, minVersion: 'TLSv1.2', rejectUnauthorized: true, verifyIdentity: true } : undefined,
  };
}

export async function getGeminiApiKey() {
  if (process.env.GEMINI_SECRET_ARN) {
    const s = await getSecret(process.env.GEMINI_SECRET_ARN);
    const key = typeof s === 'string' ? s : s.GEMINI_API_KEY ?? s.apiKey;
    if (key) return key;
  }
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  throw new Error('Gemini API Key가 설정되지 않았습니다(GEMINI_SECRET_ARN 또는 GEMINI_API_KEY).');
}
