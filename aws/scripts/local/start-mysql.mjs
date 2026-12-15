// Docker 없이 로컬 MySQL 8.4를 띄운다(mysql-memory-server). 첫 실행 때 MySQL 바이너리를 내려받는다.
// 데이터는 프로세스를 끄면 사라진다. 데이터를 남기려면 docker compose의 mysql을 쓰세요.
// 사용: node scripts/local/start-mysql.mjs   (사전: cd backend && npm install)
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(join(root, 'backend', 'package.json'));
const { createDB } = await import(pathToFileURL(require.resolve('mysql-memory-server')).href);

const port = Number(process.env.LOCAL_MYSQL_PORT || 3307);
const db = await createDB({ version: '8.4.x', dbName: 'tarotapp', port, logLevel: 'ERROR' });
console.log(JSON.stringify({ msg: 'local_mysql_ready', host: '127.0.0.1', port: db.port, user: db.username, password: '', database: db.dbName }));
console.log(`backend/.env 예: DB_HOST=127.0.0.1 DB_PORT=${db.port} DB_USER=${db.username} DB_PASSWORD= DB_NAME=${db.dbName}`);

const stop = async () => {
  await db.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
