const path=require('node:path'),fs=require('node:fs'),cryptoNode=require('node:crypto');
const {createRequire}=require('node:module');
const {JSDOM,VirtualConsole}=createRequire(path.resolve('../frontend/package.json'))('jsdom');
const assert=require('node:assert/strict');
const html=fs.readFileSync('work/t26/index.html','utf8');
const assets=JSON.parse(fs.readFileSync('work/t26/images.json','utf8'));
const js=html.match(/<script type="module">([\s\S]*)<\/script>/)[1];
assert.ok(html.includes('sha256-'+cryptoNode.createHash('sha256').update(js).digest('base64')));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const errors=[];
function boot(url){
 const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));vc.on('error',e=>errors.push(String(e)));
 const dom=new JSDOM(html.replace('<script type="module">','<script>'),{url,runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){
  w.matchMedia=()=>({matches:true,addEventListener(){},removeEventListener(){}});
  w.fetch=()=>{errors.push('External fetch');throw Error()};w.scrollTo=()=>{};
 }});
 const d=dom.window.document;
 const find=t=>Array.from(d.querySelectorAll('button,a')).find(b=>b.textContent.includes(t)&&!b.disabled);
 const until=async fn=>{for(let i=0;i<310;i++){let b=fn();if(b)return b;await sleep(30)}
 throw Error('Timed out '+d.body.textContent.slice(0,280)+' '+errors.join(',').slice(0,190));};
 const click=async t=>{const b=await until(()=>find(t));b.click();await sleep(45);};
 const img=()=>{for(const elt of d.querySelectorAll('img')){
  let a=new URL(elt.src);assert.equal(a.host,new URL(url).host);
  let file=a.pathname.slice('/tarot-gg/releases/0f160b9d413317ccedcf06f6/'.length);
  assert.ok(assets[file],a.pathname);}};
 return {dom,d,find,until,click,img};
}
(async()=>{
 for(const dir of ['/','/tarot/','/tarot-gg/public/26/index.html']){
 const url='http://site.example'+dir;
 const {dom,d,until,click,img}=boot(url);
 await until(()=>d.querySelector('img'));img();await click('클래식 타로');
 await click('카드 뽑기');await until(()=>d.querySelectorAll('section[aria-label="기본 해석"] h3').length===3);
 assert.equal(new Set([...d.querySelectorAll('img')].map(im=>im.src)).size,3);img();
 await click('다시 뽑기');await click('한 장');await click('카드 뽑기');await until(()=>d.querySelectorAll('section[aria-label="기본 해석"] h3').length===1);img();
 dom.window.location.hash='#about';await until(()=>d.querySelectorAll('article img').length===4);img();
 dom.window.close();console.log('PASS',dir,'intro, classic 1+3, about');
 }
 const host='http://site.example/tarot/';
 const {dom,d,click,until,img}=boot(host);
 await click('타로 보러 가기');
 for(let i=0;i<10;i++){
   let b=await until(()=>d.querySelector('button:not(:disabled)'));b.click();await click(i===9?'최종 티어 공개':'다음 문제');
 }
 await click('연애 랭크전');await click('빨리 감기');
 await until(()=>d.querySelectorAll('button[aria-label$="번 카드 고르기"]:not(:disabled)').length===9); img();
 d.querySelector('button[aria-label^="5번"]').click();
 await until(()=>d.body.textContent.includes('기본 해석'));img();
 await click('결과 링크 복사');
 const value=d.querySelector("textarea").value.split('\n').find(x=>x.startsWith(host+'#r/love/'));
 assert.ok(value);const repeat=boot(value);
 await repeat.until(()=>repeat.d.body.textContent.includes('기본 해석'));repeat.img();repeat.dom.window.close();
 await click('다른 주제');await click('재물 파밍');await click('나가기');await click('인생 전직 퀘스트');await click('나가기');await click('오늘의 일일 퀘스트');img();
 dom.window.close();
 assert.deepEqual(errors,[]);console.log('PASS 10 quiz, topics 4, fan 9, pick, result, sharing, zero API');
})().catch(e=>{console.error(e.message,errors.slice(0,3));process.exit(1)});