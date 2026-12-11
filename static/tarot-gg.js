'use strict';
/* 소개 페이지(/) 장식. common.js가 먼저 로드되어야 한다. */
// 랜딩 페이지 장식용 카드(덱 번호): 탑 16, 마법사 1, 별 17
const showCards={tower:{dbid:16,name:'탑'},magician:{dbid:1,name:'마법사'},star:{dbid:17,name:'별'}};

function heroCard(){return `<svg viewBox="0 0 150 236" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="hg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2c2550"/><stop offset="1" stop-color="#1a1533"/></linearGradient></defs><rect x="2" y="2" width="146" height="232" rx="6" fill="url(#hg)" stroke="#e0c086" stroke-width="1.5"/><rect x="8" y="8" width="134" height="220" rx="3" fill="none" stroke="#90784e" stroke-width=".7"/><circle cx="75" cy="108" r="52" fill="none" stroke="#b39966"/><circle cx="75" cy="108" r="44" fill="none" stroke="#90784e" stroke-dasharray="2 4"/><g transform="translate(25 60)">${emblem({color:'#efd48b'},5).replace('<svg viewBox="0 0 100 94" aria-hidden="true">','').replace('</svg>','')}</g><text x="75" y="24" text-anchor="middle" fill="#e8c889" font-family="Georgia" font-size="11">XXI</text><text x="75" y="186" text-anchor="middle" fill="#e8c889" font-family="Georgia" font-size="12" letter-spacing="1">THE RANK</text><text x="75" y="200" text-anchor="middle" fill="#a49bb8" font-family="Georgia" font-size="6.5" letter-spacing="1">DESTINY UNLOCKED</text><text x="75" y="221" text-anchor="middle" fill="#90784e" font-family="Georgia" font-size="5" letter-spacing=".6">THE RANKED TAROT EXPERIENCE</text></svg>`}

document.querySelector('#hero-front').innerHTML=heroCard();
document.querySelectorAll('[data-back]').forEach(el=>el.innerHTML=tarot(null));
document.querySelectorAll('.card3d.left .front').forEach(el=>el.innerHTML=tarot(showCards.star));
document.querySelectorAll('.card3d.right .front').forEach(el=>el.innerHTML=tarot(showCards.magician));
document.querySelector('#rankgrid').innerHTML=tiers.map((t,i)=>`<article class="rank" style="--tier:${t.color};--lv:${i}">${emblem(t,i)}<div class="ped"><b>${t.name}</b><span class="ranktitle">${t.title}</span><span class="rng">정답 ${t.range}</span></div></article>`).join('');
document.querySelector('#tower-preview').innerHTML=tarot(showCards.tower);

tilt(document.querySelector('#stage'),document.querySelector('#spread'),[8,-14],34);
tilt(document.querySelector('.showcard'),document.querySelector('#tower-tilt'),[6,-16],40);

