'use strict';
/* TAROT.GG 공통: 티어 정보, 이스케이프, 엠블럼/카드 그림, 기울기 효과. 정답·채점·추첨·해석은 서버(/api)가 처리한다. */
const tiers=[
 {name:'BRONZE',title:'튜토리얼 수련생',range:'0–1개',color:'#bd9069'},
 {name:'SILVER',title:'두뇌 절전모드',range:'2–3개',color:'#b8c2d2'},
 {name:'GOLD',title:'평범한 지구인',range:'4–5개',color:'#d7b85d'},
 {name:'DIAMOND',title:'두뇌 풀가동',range:'6–7개',color:'#8fb9ee'},
 {name:'MASTER',title:'인간 계산기',range:'8–9개',color:'#c1a0ed'},
 {name:'CHALLENGER',title:'운명을 설계하는 자',range:'10개',color:'#efd48b'}];
const topicNames={love:'연애 랭크전',money:'재물 파밍',career:'인생 전직 퀘스트',daily:'오늘의 일일 퀘스트'};
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function emblem(t,i){return `<svg viewBox="0 0 100 94" aria-hidden="true"><g stroke="${t.color}" stroke-width="1.2" fill="${t.color}" fill-opacity=".13"><path d="M50 5 80 21 76 57 50 89 24 57 20 21Z"/><path d="M21 28 ${Math.max(2,13-i*2)} 13 12 49 26 65M79 28 ${Math.min(98,87+i*2)} 13 88 49 74 65"/><path d="M50 12 70 26 67 53 50 75 33 53 30 26Z"/></g><path d="M50 22 68 46 50 69 32 46Z" fill="${t.color}"/><path d="M50 22V46H32Z" fill="#fff" opacity=".4"/><path d="M50 46H68L50 69Z" fill="#000" opacity=".25"/>${i>=3?`<circle cx="50" cy="46" r="6" fill="#23222d" stroke="${t.color}"/>`:''}</svg>`}

/* 카드 그림: c가 없으면 TAROT.GG 뒷면, 있으면 78장 덱의 앞면 */
/* 카드 비율은 3:5(600x1000) */
function tarot(c,rev){
  const href=c?`/cards/${c.dbid}`:'/static/card-back.svg';
  const tr=rev?' transform="rotate(180 300 500)"':'';
  return `<svg viewBox="0 0 600 1000" aria-hidden="true"><image href="${href}" width="600" height="1000" preserveAspectRatio="none"${tr}/></svg>`;
}

/* pointer tilt */
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
function tilt(area,target,base,amp){if(reduce||!area||!target)return;area.addEventListener('pointermove',e=>{const r=area.getBoundingClientRect();const x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;target.style.setProperty('--ry',(base[1]+(x-.5)*amp)+'deg');target.style.setProperty('--rx',(base[0]-(y-.5)*amp*.7)+'deg');target.querySelectorAll('.sheen').forEach(s=>{s.style.setProperty('--mx',x*100+'%');s.style.setProperty('--my',y*100+'%')})});area.addEventListener('pointerleave',()=>{target.style.removeProperty('--ry');target.style.removeProperty('--rx')})}
