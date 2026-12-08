'use strict';
/* TAROT.GG 프런트. 정답·채점·티어·카드 추첨·해석은 모두 서버(/api)가 처리한다. */
const tiers=[
 {name:'BRONZE',title:'튜토리얼 수련생',range:'0–1개',color:'#bd9069'},
 {name:'SILVER',title:'두뇌 절전모드',range:'2–3개',color:'#b8c2d2'},
 {name:'GOLD',title:'평범한 지구인',range:'4–5개',color:'#d7b85d'},
 {name:'DIAMOND',title:'두뇌 풀가동',range:'6–7개',color:'#8fb9ee'},
 {name:'MASTER',title:'인간 계산기',range:'8–9개',color:'#c1a0ed'},
 {name:'CHALLENGER',title:'운명을 설계하는 자',range:'10개',color:'#efd48b'}];
const topicNames={love:'연애 랭크전',money:'재물 파밍',career:'인생 전직 퀘스트',daily:'오늘의 일일 퀘스트'};
// 랜딩 페이지 장식용 카드(덱 번호): 탑 16, 마법사 1, 별 17
const showCards={tower:{dbid:16,name:'탑'},magician:{dbid:1,name:'마법사'},star:{dbid:17,name:'별'}};

const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function emblem(t,i){return `<svg viewBox="0 0 100 94" aria-hidden="true"><g stroke="${t.color}" stroke-width="1.2" fill="${t.color}" fill-opacity=".13"><path d="M50 5 80 21 76 57 50 89 24 57 20 21Z"/><path d="M21 28 ${Math.max(2,13-i*2)} 13 12 49 26 65M79 28 ${Math.min(98,87+i*2)} 13 88 49 74 65"/><path d="M50 12 70 26 67 53 50 75 33 53 30 26Z"/></g><path d="M50 22 68 46 50 69 32 46Z" fill="${t.color}"/><path d="M50 22V46H32Z" fill="#fff" opacity=".4"/><path d="M50 46H68L50 69Z" fill="#000" opacity=".25"/>${i>=3?`<circle cx="50" cy="46" r="6" fill="#23222d" stroke="${t.color}"/>`:''}</svg>`}

/* 카드 그림: c가 없으면 TAROT.GG 뒷면, 있으면 78장 덱의 앞면 */
/* 카드 비율은 3:5(600x1000) */
function tarot(c,rev){
  const href=c?`/cards/${c.dbid}`:'/static/card-back.svg';
  const tr=rev?' transform="rotate(180 300 500)"':'';
  return `<svg viewBox="0 0 600 1000" aria-hidden="true"><image href="${href}" width="600" height="1000" preserveAspectRatio="none"${tr}/></svg>`;
}

function heroCard(){return `<svg viewBox="0 0 150 236" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="hg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2c2550"/><stop offset="1" stop-color="#1a1533"/></linearGradient></defs><rect x="2" y="2" width="146" height="232" rx="6" fill="url(#hg)" stroke="#e0c086" stroke-width="1.5"/><rect x="8" y="8" width="134" height="220" rx="3" fill="none" stroke="#90784e" stroke-width=".7"/><circle cx="75" cy="108" r="52" fill="none" stroke="#b39966"/><circle cx="75" cy="108" r="44" fill="none" stroke="#90784e" stroke-dasharray="2 4"/><g transform="translate(25 60)">${emblem({color:'#efd48b'},5).replace('<svg viewBox="0 0 100 94" aria-hidden="true">','').replace('</svg>','')}</g><text x="75" y="24" text-anchor="middle" fill="#e8c889" font-family="Georgia" font-size="11">XXI</text><text x="75" y="186" text-anchor="middle" fill="#e8c889" font-family="Georgia" font-size="12" letter-spacing="1">THE RANK</text><text x="75" y="200" text-anchor="middle" fill="#a49bb8" font-family="Georgia" font-size="6.5" letter-spacing="1">DESTINY UNLOCKED</text><text x="75" y="221" text-anchor="middle" fill="#90784e" font-family="Georgia" font-size="5" letter-spacing=".6">THE RANKED TAROT EXPERIENCE</text></svg>`}

document.querySelector('#hero-front').innerHTML=heroCard();
document.querySelectorAll('[data-back]').forEach(el=>el.innerHTML=tarot(null));
document.querySelectorAll('.card3d.left .front').forEach(el=>el.innerHTML=tarot(showCards.star));
document.querySelectorAll('.card3d.right .front').forEach(el=>el.innerHTML=tarot(showCards.magician));
document.querySelector('#rankgrid').innerHTML=tiers.map((t,i)=>`<article class="rank" style="--tier:${t.color};--lv:${i}">${emblem(t,i)}<div class="ped"><b>${t.name}</b><span class="ranktitle">${t.title}</span><span class="rng">정답 ${t.range}</span></div></article>`).join('');
document.querySelector('#tower-preview').innerHTML=tarot(showCards.tower);

/* pointer tilt */
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
function tilt(area,target,base,amp){if(reduce||!area||!target)return;area.addEventListener('pointermove',e=>{const r=area.getBoundingClientRect();const x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;target.style.setProperty('--ry',(base[1]+(x-.5)*amp)+'deg');target.style.setProperty('--rx',(base[0]-(y-.5)*amp*.7)+'deg');target.querySelectorAll('.sheen').forEach(s=>{s.style.setProperty('--mx',x*100+'%');s.style.setProperty('--my',y*100+'%')})});area.addEventListener('pointerleave',()=>{target.style.removeProperty('--ry');target.style.removeProperty('--rx')})}
tilt(document.querySelector('#stage'),document.querySelector('#spread'),[8,-14],34);
tilt(document.querySelector('.showcard'),document.querySelector('#tower-tilt'),[6,-16],40);

/* ---------------- 서비스 ---------------- */
const game=document.querySelector('#game'),status=document.querySelector('#status');
let sid=null,q=null,answered=null,final=null,topic='love',result=null,busy=false;
let timerId=null,deadline=0,limit=3000;

async function api(path,body){
  const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});
  if(!r.ok){
    let msg='요청에 실패했습니다.';try{msg=(await r.json()).detail||msg}catch(e){}
    const err=new Error(msg);err.status=r.status;throw err;
  }
  return r.json();
}
function fail(err){
  stopTimer();busy=false;
  const expired=err.status===404;
  setView(`<div class="center"><h3>${expired?'세션이 만료되었어요':'앗, 문제가 생겼어요'}</h3>${master(esc(err.message))}<button class="btn" data-act="home">처음으로</button></div>`,'ERROR',true);
}
function stopTimer(){if(timerId){clearInterval(timerId);timerId=null}}
function startTimer(){
  stopTimer();deadline=performance.now()+limit;
  const tick=()=>{const left=Math.max(0,deadline-performance.now());
    const bar=game.querySelector('.timer i'),num=game.querySelector('.timer b'),box=game.querySelector('.timer');
    if(bar)bar.style.transform=`scaleX(${left/limit})`;if(num)num.textContent=Math.ceil(left/1000);
    if(box)box.classList.toggle('low',left<=1000);
    if(left<=0){stopTimer();submit(null)}};
  tick();timerId=setInterval(tick,100);
}
function master(s){return `<div class="master"><b>TAROT MASTER</b>${s}</div>`}
function setView(html,s,focus=false){stopTimer();game.innerHTML=html;status.textContent=s;
  if(focus){const el=game.querySelector('h3');if(el){el.tabIndex=-1;el.focus({preventScroll:true})}}}

function home(){sid=null;setView(`<div class="center"><div class="eyebrow">PLACEMENT MATCH</div><div class="result-emblem">${emblem({color:'#9b98ac'},0)}</div><h3>지능 랭크전 : 배치고사</h3><p>10문제. 6개의 티어. 자존심을 건 한 판.</p>${master('타로를 봐달라고? 좋아. 일단 네가 어디까지 알아들을 수 있는지 확인해 보자.')}<button class="btn" data-act="start">랭크전 시작 →</button><p class="hint">검색 금지. 친구 찬스 금지. 오직 뇌지컬로 승부.<br>한 문제당 제한시간 3초.</p></div>`,'UNRANKED')}

async function start(){
  if(busy)return;busy=true;
  try{const r=await api('/api/quiz/start');sid=r.sid;q=r;answered=null;final=null;showQuestion(true)}
  catch(e){fail(e)}finally{busy=false}
}

function showQuestion(focus){
  limit=q.limit_ms;
  const done=!!answered;
  const feedback=!done?'':`${master(`${answered.correct?'<strong style="color:var(--green)">정답. 뭐야, 좀 치는데?</strong>':answered.timed_out?'<strong style="color:var(--red)">시간 초과. 3초 안에 못 풀면 오답 처리다.</strong>':'<strong style="color:var(--red)">오답. 출제자의 뇌절을 읽지 못했군.</strong>'}<br>${esc(answered.explain)}`)}<div class="game-nav"><button class="btn" data-act="next">${answered.done?'최종 티어 공개':'다음 문제'} →</button></div>`;
  setView(`<div class="eyebrow">QUESTION ${String(q.i+1).padStart(2,'0')} / ${q.total}</div><div class="progress">${Array.from({length:q.total},(_,i)=>`<span class="${i<q.i||(i===q.i&&done)?'active':i===q.i?'current':''}"></span>`).join('')}</div><div class="timer${done?' stopped':''}" role="timer" aria-live="off"><span class="track" aria-hidden="true"><i></i></span><b>${done?'–':limit/1000}</b><small>초</small></div><h3>${esc(q.q)}</h3><div class="answergrid">${q.choices.map((a,j)=>`<button data-answer="${j}" class="answer ${done&&j===answered.answer?'correct':done&&j===answered.choice?'wrong':''}" ${done?'disabled':''}><span class="letter">${'ABCD'[j]}.</span>${esc(a)}</button>`).join('')}</div>${feedback}`,`PLACEMENT ${q.i+1}/${q.total}`,focus);
  if(!done)startTimer();
}

async function submit(choice){
  if(busy||answered)return;busy=true;stopTimer();
  try{
    const r=await api('/api/quiz/answer',{sid,choice});
    answered={...r,choice};if(r.done)final=r.result;
    showQuestion(false);const n=game.querySelector('[data-act="next"]');if(n)n.focus({preventScroll:true});
  }catch(e){fail(e)}finally{busy=false}
}

async function next(){
  if(busy||!answered)return;
  if(answered.done){showRanking();return}
  busy=true;
  try{q=await api('/api/quiz/next',{sid});answered=null;showQuestion(true)}
  catch(e){fail(e)}finally{busy=false}
}

function showRanking(){
  const i=final.tier,t=tiers[i];
  setView(`<div class="center" style="--tier:${t.color}"><div class="eyebrow">RANK UNLOCKED</div><div class="result-emblem">${emblem(t,i)}</div><div class="result-tier">${esc(final.name)}</div><h3>${esc(final.title)} · ${final.score}/10</h3>${master(esc(final.msg))}<h3 style="font-size:20px">이제 어떤 운명을 봐줄까?</h3><div class="picktopics">${Object.entries(topicNames).map(([id,n])=>`<button data-topic="${id}">${n} →</button>`).join('')}</div><button class="btn ghost small" data-act="start">배치고사 다시 보기</button></div>`,final.name,true);
}

async function drawCards(t){
  if(busy)return;busy=true;topic=t||topic;
  try{
    const r=await api('/api/reading/draw',{sid,topic});
    setView(`<div class="center"><div class="eyebrow">${topic.toUpperCase()} / SELECT A CARD</div><h3>${esc(r.topic_name)}</h3>${master('티어가 높든 낮든, 뒤집힌 카드 앞에서는 평등하다. 한 장을 골라.')}<div class="deck">${Array.from({length:r.count},(_,i)=>`<button class="cardpick" data-card="${i}" aria-label="${i+1}번 타로 카드 선택">${tarot(null)}<span>0${i+1}</span></button>`).join('')}</div><button class="btn ghost small" data-act="rank">주제 다시 선택</button></div>`,final.name,true);
  }catch(e){fail(e)}finally{busy=false}
}

async function pickCard(n){
  if(busy)return;busy=true;
  game.querySelectorAll('.cardpick').forEach(b=>b.disabled=true);
  try{
    const r=await api('/api/reading/pick',{sid,pick:n});result=r;
    const c=r.card,dir=c.reversed?'역방향':'정방향';
    setView(`<div class="eyebrow">DESTINY UNLOCKED / ${esc(r.tier.name)}</div><div class="reveal" style="margin-top:18px">${tarot({dbid:c.id},c.reversed)}<div><h3>${esc(c.name)}</h3><div class="eyebrow">${dir.toUpperCase()==='정방향'?'UPRIGHT':'REVERSED'} · ${dir}</div><p class="hint">${esc(c.keywords)}</p><div class="reading">${esc(r.reading)}</div></div></div>${master(esc(r.master))}<div class="quest"><b>오늘의 승급 퀘스트</b>${esc(r.quest)}</div><div class="game-nav"><button class="btn ghost small" data-act="copy">결과 링크 복사</button><button class="btn ghost small" data-act="rank">다른 주제</button><button class="btn small" data-act="draw">다시 뽑기</button></div><p id="copy-status" class="hint" role="status"></p>`,r.tier.name,true);
  }catch(e){fail(e)}finally{busy=false}
}

async function copyResult(){
  const url=`${location.origin}/r/${result.share_id}`;
  const value=`TAROT.GG | ${result.tier.name} (${final.score}/10)\n${topicNames[topic]}: ${result.card.name}\n${result.reading}\n${url}\n너는 무슨 티어냐?`;
  const out=document.querySelector('#copy-status');
  try{
    if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(value)}
    else{const el=document.createElement('textarea');el.value=value;el.style.position='fixed';el.style.opacity='0';document.body.appendChild(el);el.select();const ok=document.execCommand('copy');el.remove();if(!ok)throw Error('copy')}
    out.textContent='결과와 링크를 복사했습니다. 친구에게 붙여넣어 공유하세요.';
  }catch(e){
    out.textContent='자동 복사가 지원되지 않습니다. 아래 내용을 직접 복사하세요.';
    const el=document.createElement('textarea');el.value=value;el.readOnly=true;
    el.style.cssText='width:100%;min-height:100px;background:#222230;color:white;border:1px solid #66583e;padding:8px';out.after(el);el.select();
  }
}

game.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b||b.disabled)return;
  if(b.dataset.answer!==undefined){submit(Number(b.dataset.answer));return}
  if(b.dataset.topic){drawCards(b.dataset.topic);return}
  if(b.dataset.card!==undefined){pickCard(Number(b.dataset.card));return}
  switch(b.dataset.act){
    case 'home':home();break;
    case 'start':start();break;
    case 'next':next();break;
    case 'rank':showRanking();break;
    case 'draw':drawCards();break;
    case 'copy':copyResult();break;
  }
});
home();
