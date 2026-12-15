import rdsProfiles from 'aws-ssl-profiles';
import mysql, { type Pool, type PoolOptions } from 'mysql2/promise';
import type { AppConfig } from '../config.js';

/** RDS가 관리하는 Secrets Manager 비밀({username, password})을 읽는다. */
async function readDbSecret(arn: string, region?: string): Promise<{ username: string; password: string }> {
  const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
  const res = await new SecretsManagerClient({ region }).send(new GetSecretValueCommand({ SecretId: arn }));
  const value = JSON.parse(res.SecretString ?? '{}');
  if (!value.username || !value.password) throw new Error('DB 비밀에 username/password가 없습니다.');
  return value;
}

export async function createPool(cfg: AppConfig, extra: Partial<PoolOptions> = {}): Promise<Pool> {
  let { user, password } = cfg.db;
  if (cfg.db.secretArn) {
    const s = await readDbSecret(cfg.db.secretArn, cfg.ai.region);
    user = s.username;
    password = s.password;
  }
  if (!user) throw new Error('DB_USER 또는 DB_SECRET_ARN을 설정해 주세요.');
  const pool = mysql.createPool({
    host: cfg.db.host,
    port: cfg.db.port,
    user,
    password,
    database: cfg.db.database,
    connectionLimit: cfg.db.connectionLimit,
    waitForConnections: true,
    enableKeepAlive: true,
    charset: 'utf8mb4',
    timezone: 'Z',
    ssl: cfg.db.ssl === 'rds' ? { ca: rdsProfiles.ca, minVersion: 'TLSv1.2', rejectUnauthorized: true, verifyIdentity: true } : undefined,
    ...extra,
  });
  // 세션 시간대를 UTC로 고정해 CURRENT_TIMESTAMP와 JS Date 변환을 일치시킨다.
  pool.pool.on('connection', (conn) => {
    conn.query("SET time_zone = '+00:00'");
  });
  return pool;
}
