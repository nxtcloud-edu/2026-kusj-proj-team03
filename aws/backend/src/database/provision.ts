// Production bootstrap following migration. Fixed identities, no SQL identifiers from input.
import { randomBytes } from 'node:crypto';
import { GetSecretValueCommand, PutSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { loadConfig } from '../config.js';
import { createPool } from './pool.js';

const cfg=loadConfig();
if (cfg.db.database!=='tarotapp' || cfg.db.ssl!=='rds' || !cfg.db.secretArn) throw new Error('RDS migration environment required');
const client=new SecretsManagerClient({region:cfg.ai.region});
const pool=await createPool(cfg,{connectionLimit:1});
const accounts=[
  ['tarot_api',process.env.APP_SECRET_ARN,[
    "GRANT SELECT, INSERT, UPDATE ON tarotapp.readings TO 'tarot_api'@'%'",
    "GRANT SELECT, INSERT, UPDATE, DELETE ON tarotapp.quiz_sessions TO 'tarot_api'@'%'"]],
  ['tarot_worker',process.env.WORKER_SECRET_ARN,[
    "GRANT SELECT, UPDATE (ai_note, ai_type, ai_status, error_message) ON tarotapp.readings TO 'tarot_worker'@'%'",
    "GRANT SELECT (sid, state, expires_at) ON tarotapp.quiz_sessions TO 'tarot_worker'@'%'"]]
] as const;
try {
  for(const [username,arn,grants] of accounts) {
    if(!arn) throw new Error('Missing app or worker secret ARN');
    let password:string;
    try {
      const val=await client.send(new GetSecretValueCommand({SecretId:arn}));
      const data=JSON.parse(val.SecretString || '{}');
      if(data.username!==username || !/^[a-f0-9]{64}$/.test(data.password)) throw new Error('Unexpected secret format');
      password=data.password;
    } catch(e) {
      if((e as Error).name!=='ResourceNotFoundException') throw e;
      password=randomBytes(32).toString('hex');
      await client.send(new PutSecretValueCommand({SecretId:arn,SecretString:JSON.stringify({username,password})}));
    }
    await pool.query("CREATE USER IF NOT EXISTS ?@'%' IDENTIFIED BY ? REQUIRE SSL",[username,password]);
    for(const command of grants) await pool.query(command);
    const check=await createPool({...cfg,db:{...cfg.db,secretArn:arn}},{connectionLimit:1});
    try {await check.query('SELECT id FROM readings LIMIT 0');} finally {await check.end();}
  }
} catch(e) {
  console.error('DB bootstrap failed', (e as {code?:string}).code || (e as Error).name);
  process.exitCode=1;
} finally {await pool.end();client.destroy();}
