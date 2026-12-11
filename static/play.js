'use strict';
/* 본 서비스(/play). common.js가 먼저 로드되어야 한다. */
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
  const expired=err.status===410;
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

/* 주제 선택 → 비주얼 노벨 리딩(vn.js). again이면 인사 대사를 건너뛰고 바로 카드를 섞는다. */
let character=null;
const panel=document.querySelector('.game');
function showPanel(){VN.exit();panel.hidden=false}

async function drawCards(t){
  if(busy)return;busy=true;
  const again=!t||t===topic&&!!character;
  topic=t||topic;
  try{
    const r=await api('/api/reading/draw',{sid,topic});
    character=r.character;
    panel.hidden=true;
    VN.run({
      character, topicName:r.topic_name, tierName:final.name, tierMsg:final.msg, again, count:r.count,
      pick:n=>api('/api/reading/pick',{sid,pick:n}),
      onDone:res=>{panel.hidden=false;showResult(res)},
      onError:e=>{panel.hidden=false;fail(e)},
    });
  }catch(e){showPanel();fail(e)}finally{busy=false}
}
VN.onExit=()=>{panel.hidden=false;showRanking()};

function showResult(r){
  result=r;
  const c=r.card,dir=c.reversed?'역방향':'정방향';
  setView(`<div class="eyebrow">DESTINY UNLOCKED / ${esc(r.tier.name)}</div><div class="reveal" style="margin-top:18px">${tarot({dbid:c.id},c.reversed)}<div><h3>${esc(c.name)}</h3><div class="eyebrow">${c.reversed?'REVERSED':'UPRIGHT'} · ${dir}</div><p class="hint">${esc(c.keywords)}</p><div class="reading">${esc(r.reading)}</div></div></div><div class="master" style="--accent:${esc(character.accent)}"><b>${esc(character.name)} · ${esc(character.title)}</b>${esc(r.master)}</div><div class="quest"><b>오늘의 승급 퀘스트</b>${esc(r.quest)}</div><div class="game-nav"><button class="btn ghost small" data-act="copy">결과 링크 복사</button><button class="btn ghost small" data-act="rank">다른 주제</button><button class="btn small" data-act="draw">다시 뽑기</button></div><p id="copy-status" class="hint" role="status"></p>`,r.tier.name,true);
  panel.scrollIntoView({behavior:'smooth',block:'start'});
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
  if(b.dataset.topic){character=null;drawCards(b.dataset.topic);return}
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
