// Real Express handlers in process. The data store, transport and model are test doubles.
import { IncomingMessage, ServerResponse } from 'node:http';
import { Duplex } from 'node:stream';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { createApp } from '../../backend/dist/app.js';
import { loadConfig } from '../../backend/dist/config.js';
import { mockReading } from '../../lambda/gemini/lib/analysis.js';
import { processReading } from '../../lambda/gemini/lib/worker.js';
import { importLegacyShares } from '../../backend/dist/database/importLegacyShares.js';

process.env.LOG_SILENT='true';
const records=new Map(), states=new Map(), jobs=[];
const sessions={
  async create(state){ const id=randomBytes(16).toString('hex'); states.set(id,state); return id; },
  async isLive(id){ return states.has(id); },
  async withSession(id,callback){ return callback(states.get(id)); },
};
const readings={
  async ping(){},
  async create(input){
    const id=records.size+1, share_id=randomBytes(6).toString('hex');
    const row={...input,id,share_id,session_id:input.sessionId,card_id:input.cardId,card_name:input.cardName,
      card_keywords:input.cardKeywords,base_reading:input.baseReading,ai_status:'idle'};
    records.set(id,row);return row;
  },
  async getByShareId(s){return [...records.values()].find(x=>x.share_id===s);},
  async getById(id){return records.get(id);},
  async markPending(id,ai_type,request_id){
    const row=records.get(id);
    if(['pending','processing'].includes(row.ai_status)) return 'busy';
    Object.assign(row,{ai_status:'pending',ai_type,request_id});return 'ok';
  },
  async expireStale(){},
};
const config=loadConfig();
config.originVerifySecret='local-test-only';
config.ai.rateLimitPerMinute=80;
const app=createApp({config,readings,sessions,invoker:{async dispatch(job){jobs.push(job);}}});
async function call(method,url,data,expect=200,sid,verify=true){
  const socket=new Duplex({read(){},write(_c,_e,cb){cb();}});
  socket.remoteAddress='127.0.0.1';
  const req=new IncomingMessage(socket);
  req.method=method; req.url='/api'+url;req.httpVersion='1.1';
  const txt=data?JSON.stringify(data):'';
  req.headers={host:'local.test',...(verify?{'x-origin-verify':config.originVerifySecret}:{}),
    ...(sid?{'x-reading-session':sid}:{}),...(txt?{'content-type':'application/json','content-length':String(Buffer.byteLength(txt))}:{})};
  const res=new ServerResponse(req); res.assignSocket(socket);
  const finish=once(res,'finish');
  const end=res.end; let payload='';
  res.end=function(b,...a){if(b) payload+=b.toString();return end.call(this,b,...a);};
  app(req,res);
  if(txt) req.push(Buffer.from(txt));
  req.complete=true; req.push(null);
  await finish;
  assert.equal(res.statusCode,expect,url+' '+payload.slice(0,100));return JSON.parse(payload);
}
const get=(url,status,sid)=>call('GET',url,null,status,sid);
const post=(url,body,status)=>call('POST',url,body,status);
await call('GET','/config',null,403,null,false);
assert.equal((await get('/health')).db,'ok');
const {sid,total}=await post('/quiz/start',{});
assert.equal(total,10);
for(let i=0;i<total;i++){
  const answer=await post('/quiz/answer',{sid,choice:states.get(sid).questions[i].answer});
  if(i<9) await post('/quiz/next',{sid}); else assert.equal(answer.result.score,10);
}
assert.equal((await post('/reading/draw',{sid,topic:'career'})).count,9);
const result=await post('/reading/pick',{sid,pick:2},201);
assert.equal((await get('/share/'+result.share_id)).base_reading,result.base_reading);
const input={sid,shareId:result.share_id};
const accepted=await post('/gemini-readings',input,202);
await post('/nova-readings',input,409);
await post('/nova-readings',{...input,sid:'wrong'},403);
assert.equal((await get(accepted.status_url)).ai_status,'pending');
const db={async execute(sql,args){
  const row=records.get(1);
  if(sql.startsWith('SELECT'))return [[{...row}]];
  if(sql.includes("SET ai_status = 'processing'")) row.ai_status='processing';
  if(sql.includes('SET ai_note')) {row.ai_status='completed';row.ai_note=args[0];}
  return [{affectedRows:1}];
}};
await processReading({...jobs[0],db,analyze:r=>mockReading(r)});
assert.equal((await get(accepted.status_url)).ai_status,'completed');
await post('/nova-readings',input,202);
assert.equal(jobs[1].aiType,'nova');
assert.equal((await processReading({...jobs[0],db,analyze:()=>assert.fail()})).reason,'stale_request');
console.log('PASS Express: origin / quiz / draw / share / 202 / 409 / 403 / worker / stale request');
const cards=await get('/draw?spread=three');
const c=await post('/classic',{cards,question:'이번 학기에 준비할 일은?'},201);
const status='/readings/'+c.reading.share_id+'/status';
await get(status,403);
await get('/share/'+c.reading.share_id,403);
assert.equal((await get(status,200,c.sid)).ai_status,'idle');
await post('/gemini-readings',{sid:c.sid,shareId:c.reading.share_id},202);
const resp=await post('/interpret',{cards,ai_type:'nova'},202);
assert.equal((await get(resp.status_url,200,resp.sid)).ai_type,'nova');
await post('/classic',{cards:[cards[0],cards[0],cards[2]]},400);
console.log('PASS Express: classic draw / private access / both invokers / duplicate card rejection');
if (process.argv[2]) {
  const shares=new Map();
  const pool={execute:async(sql,p)=>{
    assert.ok(sql.startsWith('INSERT IGNORE INTO readings'));
    if(shares.has(p[0]))return [{affectedRows:0}];
    shares.set(p[0],p);return [{affectedRows:1}];
  }};
  const first=await importLegacyShares(pool,process.argv[2]);
  const second=await importLegacyShares(pool,process.argv[2]);
  assert.equal(first.invalid,0);assert.equal(first.imported,second.skipped);
  console.log('PASS SQLite read-only preview, mock MySQL destination',first,second);
}
