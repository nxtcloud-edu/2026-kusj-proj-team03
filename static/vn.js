'use strict';
/* 비주얼 노벨식 타로 리딩 연출. play.js가 VN.run()을 부른다. common.js(esc, tarot)가 먼저 로드되어야 한다.
   흐름: 캐릭터 등장 → 인사 대사 → 카드 섞기 → 3장 펼치기 → 한 장 고르기 → 뒤집기 → 해석 대사 → 퀘스트 */
const VN = (() => {
  const stage = document.querySelector('#vn');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ABORT = Symbol('abort');
  let runId = 0, fast = false;
  let finishTyping = null, advanceResolve = null, chooseResolve = null, typingTimer = null;

  const $ = s => stage.querySelector(s);
  const quick = () => reduce || fast;

  /* 현재 실행이 중단(나가기)되었으면 이후 단계를 멈춘다 */
  function guard(id) { if (id !== runId) throw ABORT; }
  const sleep = (ms, id) => new Promise(r => setTimeout(r, quick() ? Math.min(ms, 80) : ms)).then(() => guard(id));

  function build(ch, topicName) {
    stage.style.setProperty('--accent', ch.accent);
    const dust = Array.from({ length: 16 }, () =>
      `<i style="left:${(Math.random() * 100).toFixed(1)}%;animation-duration:${(7 + Math.random() * 7).toFixed(1)}s;animation-delay:-${(Math.random() * 8).toFixed(1)}s"></i>`).join('');
    stage.innerHTML = `
      <div class="vn-bg" style="background-image:url('${ch.image}')"></div>
      <div class="vn-portrait" aria-hidden="true"><img src="${ch.image}" alt=""></div>
      <div class="vn-shade"></div>
      <div class="vn-dust" aria-hidden="true">${dust}</div>
      <div class="vn-banner" aria-hidden="true"><small>${esc(topicName)}</small><b>${esc(ch.name)}</b><span>${esc(ch.title)}</span></div>
      <div class="vn-table"></div>
      <div class="vn-flash" aria-hidden="true"></div>
      <div class="vn-box">
        <div class="vn-name">${esc(ch.name)}<small>${esc(ch.title)}</small></div>
        <p class="vn-text" aria-live="polite"></p>
        <span class="vn-next" aria-hidden="true">▼</span>
      </div>
      <div class="vn-ui">
        <button type="button" class="vn-btn" data-vn="fast" aria-pressed="false">빨리 감기 ▸▸</button>
        <button type="button" class="vn-btn" data-vn="exit">나가기</button>
      </div>`;
    // 세로 사진(초상화)이면 왼쪽에 인물을 세우고 배경은 흐리게, 가로 사진이면 장면 그대로 쓴다
    const img = $('.vn-portrait img');
    const setMode = () => stage.classList.toggle('portrait', img.naturalWidth > 0 && img.naturalWidth / img.naturalHeight < 1.2);
    stage.classList.remove('portrait');
    if (img.complete) setMode(); else img.addEventListener('load', setMode, { once: true });
    $('[data-vn="fast"]').setAttribute('aria-pressed', String(fast));
    $('[data-vn="fast"]').classList.toggle('on', fast);
    stage.hidden = false;
    stage.classList.remove('on');
    void stage.offsetWidth;            // 등장 전환을 다시 재생
    stage.classList.add('on');
    stage.focus({ preventScroll: true });
    stage.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  }

  /* 대사 한 줄: 타자기 효과로 출력. hold면 클릭/Enter를 기다린다 */
  function say(text, id, { hold = true } = {}) {
    guard(id);
    const el = $('.vn-text'), next = $('.vn-next');
    next.classList.remove('show');
    stage.classList.add('talking');
    clearInterval(typingTimer);          // 앞 대사가 아직 타이핑 중이면 멈춘다
    finishTyping = null;
    return new Promise((resolve, reject) => {
      const chars = [...text];
      let i = 0;
      const done = () => {
        clearInterval(typingTimer); finishTyping = null;
        el.textContent = text;
        stage.classList.remove('talking');
        if (id !== runId) { reject(ABORT); return; }
        if (!hold) { resolve(); return; }
        next.classList.add('show');
        advanceResolve = () => { advanceResolve = null; next.classList.remove('show'); resolve(); };
        if (fast) setTimeout(() => advanceResolve && advanceResolve(), 450);
      };
      if (quick()) { done(); return; }
      el.textContent = '';
      finishTyping = done;
      typingTimer = setInterval(() => { i += 1; el.textContent = chars.slice(0, i).join(''); if (i >= chars.length) done(); }, 30);
    });
  }

  /* 클릭을 기다리지 않는 대사(연출과 동시에 흐름) */
  const narrate = (text, id) => { say(text, id, { hold: false }).catch(() => {}); };

  function advance() {
    if (finishTyping) finishTyping();
    else if (advanceResolve) advanceResolve();
  }

  /* 해석 본문을 대사 크기(약 80자)로 나눈다 */
  function pages(text) {
    const parts = text.replace(/\s+/g, ' ').trim().match(/[^.!?。…]+[.!?。…]+["'”’)\]]*\s*|[^.!?。…]+$/g) || [text];
    const out = [];
    for (const p of parts.map(s => s.trim()).filter(Boolean)) {
      if (out.length && (out[out.length - 1] + ' ' + p).length <= 80) out[out.length - 1] += ' ' + p;
      else out.push(p);
    }
    return out;
  }

  function cardHTML(i, extra = '') {
    return `<span class="vn-inner"><span class="vn-face vn-back">${tarot(null)}</span><span class="vn-face vn-front"></span></span>${extra}`;
  }

  /* n장을 부채꼴로 놓을 위치: [x(카드 너비 배수), y(카드 높이 %), 회전(도)] */
  function fan(n) {
    const mid = (n - 1) / 2;
    const step = n <= 3 ? 1.25 : n <= 5 ? 0.9 : 0.55;   // 장수가 많으면 겹쳐 놓는다
    const tilt = n <= 3 ? 7 : 5;
    return Array.from({ length: n }, (_, i) => {
      const d = i - mid;
      return [d * step, Math.abs(d) * Math.abs(d) * (n <= 3 ? 0 : 1.6) - (n <= 3 && d === 0 ? 4 : 0), d * tilt];
    });
  }

  async function shuffleAndDeal(id, count) {
    const table = $('.vn-table');
    table.innerHTML = `<div class="vn-deck">${Array.from({ length: 7 }, (_, i) =>
      `<div class="vn-card" style="--y:${-i * 0.9};--r:${(Math.random() * 6 - 3).toFixed(1)}deg">${cardHTML(i)}</div>`).join('')}</div>`;
    await sleep(500, id);
    table.classList.add('shuffling');
    await sleep(2000, id);
    table.classList.remove('shuffling');
    const spots = fan(count);
    table.classList.toggle('many', count > 5);
    table.insertAdjacentHTML('beforeend', spots.map((_, i) =>
      `<button type="button" class="vn-card dealt" data-pick="${i}" aria-label="${i + 1}번 카드 고르기" disabled>${cardHTML(i)}</button>`).join(''));
    const dealt = [...table.querySelectorAll('.dealt')];
    void table.offsetWidth;
    const gap = count > 5 ? 130 : 260;
    for (let i = 0; i < dealt.length; i += 1) {
      const [x, y, r] = spots[i];
      dealt[i].style.cssText = `--x:${x.toFixed(2)};--y:${y.toFixed(1)};--r:${r.toFixed(1)}deg;z-index:${i + 1}`;
      await sleep(gap, id);
    }
    table.querySelector('.vn-deck').classList.add('away');
    await sleep(500, id);
    return dealt;
  }

  function choose(cards) {
    const table = $('.vn-table');
    table.classList.add('choosing');
    cards.forEach(c => { c.disabled = false; });
    cards[Math.floor(cards.length / 2)].focus({ preventScroll: true });
    return new Promise(resolve => {
      chooseResolve = i => {
        chooseResolve = null;
        table.classList.remove('choosing');
        cards.forEach(c => { c.disabled = true; });
        resolve(i);
      };
    });
  }

  /* ctx: { character, topicName, tierName, tierMsg, again, pick(i) → Promise<결과>, onDone(r), onExit(), onError(e) } */
  async function run(ctx) {
    const id = ++runId;
    const ch = ctx.character;
    try {
      build(ch, ctx.topicName);
      stage.classList.toggle('again', !!ctx.again);   // 다시 뽑기는 제목 연출 생략
      await sleep(ctx.again ? 400 : 1900, id);
      if (!ctx.again) {
        for (const line of ch.intro) await say(line, id);
        await say(`${ctx.tierName} 티어라고? ${ctx.tierMsg}`, id);
      }
      narrate('그럼 카드를 섞을게. 마음속으로 질문 하나를 떠올려 봐.', id);
      const cards = await shuffleAndDeal(id, ctx.count || 3);
      narrate(cards.length > 3 ? '카드를 펼쳤어. 마음이 끌리는 카드를 한 장 골라.' : '세 장이야. 손이 가는 카드를 한 장 골라.', id);
      const n = await choose(cards);
      guard(id);

      const request = ctx.pick(n);          // 연출과 동시에 서버에 해석 요청
      request.catch(() => {});              // 아래에서 처리
      cards.forEach((c, i) => c.classList.add(i === n ? 'chosen' : 'gone'));
      await sleep(700, id);
      cards[n].classList.add('charging');
      narrate('…카드가 대답하고 있어. 조금만 기다려.', id);
      const [r] = await Promise.all([request, sleep(1200, id)]);
      guard(id);

      const c = r.card, dir = c.reversed ? '역방향' : '정방향';
      cards[n].querySelector('.vn-front').innerHTML = tarot({ dbid: c.id }, c.reversed);
      await sleep(80, id);
      cards[n].classList.remove('charging');
      cards[n].classList.add('flipped');
      $('.vn-flash').classList.add('go');
      await sleep(1100, id);
      await say(`${c.name}… ${dir}으로 나왔어.`, id);
      await say(`이 카드가 말하는 건 '${c.keywords.split('(')[0].trim()}'.`, id);
      for (const p of pages(r.reading)) await say(p, id);
      await say(`오늘의 승급 퀘스트를 줄게. “${r.quest}”`, id);
      stage.hidden = true;
      ctx.onDone(r);
    } catch (e) {
      if (e === ABORT) return;
      stage.hidden = true;
      ctx.onError(e);
    }
  }

  function exit() {
    runId += 1;                      // 진행 중인 연출 중단
    clearInterval(typingTimer);
    finishTyping = advanceResolve = chooseResolve = null;
    stage.hidden = true;
    stage.innerHTML = '';
  }

  stage.addEventListener('click', e => {
    const ui = e.target.closest('[data-vn]');
    if (ui) {
      if (ui.dataset.vn === 'fast') {
        fast = !fast;
        ui.classList.toggle('on', fast);
        ui.setAttribute('aria-pressed', String(fast));
        if (fast) advance();
      } else if (ui.dataset.vn === 'exit') { exit(); VN.onExit && VN.onExit(); }
      return;
    }
    const card = e.target.closest('[data-pick]');
    if (card) { if (chooseResolve && !card.disabled) chooseResolve(Number(card.dataset.pick)); return; }
    advance();
  });
  stage.addEventListener('keydown', e => {
    if (e.target.closest('button')) return;  // 버튼은 자체 클릭으로 처리
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); advance(); }
  });

  return { run, exit, onExit: null };
})();
