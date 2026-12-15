import { test } from 'vitest';
import assert from 'node:assert/strict';
import { api, classicMeaning, decodeResult } from '../src/services/api.ts';
import { DECK, QUESTIONS, tierIndex, TOPICS } from '../src/rules.ts';

test('78 cards, tier cutoffs and share links for every topic', () => {
  assert.equal(DECK.length, 78);
  assert.equal(Object.keys(TOPICS).length, 4);
  for (let score = 0; score <= 10; score++)
    assert.equal(tierIndex(score), Math.floor(score / 2));
  for (const t of Object.keys(TOPICS)) {
    for (const [i, card] of DECK.entries()) {
      assert.equal(card.id, i);
      for (const rev of [0, 1]) {
        const id = [t, 9, i, rev].join('/');
        const r = decodeResult('#r/' + id);
        assert.equal(r.share_id, id);
        assert.equal(r.card.name, card.name);
        assert.equal(r.card.reversed, Boolean(rev));
        assert.ok(r.base_reading.includes(card.name) && r.quest);
      }
    }
  }
  for (const h of ['#r/love/10/78/0', '#r/other/1/1/0', '#r/money/11/1/1', '#r/love/0/0/2'])
    assert.equal(decodeResult(h), null);
});

test('quiz, four readers, one pick per deal and expired session', async () => {
  let q = await api.quizStart();
  const sid = q.sid;
  assert.equal(q.total, 10);
  await assert.rejects(api.draw(sid, 'love'), {status:409});
  for (const [i, ref] of QUESTIONS.entries()) {
    assert.equal(q.i, i);
    const selected = q.choices.indexOf(ref.choices[ref.answer]);
    const a = await api.quizAnswer(sid, selected);
    assert.equal(a.correct, true);
    await assert.rejects(api.quizAnswer(sid, selected), {status:409});
    if (i === 9) assert.equal(a.result.score, 10);
    else q = await api.quizNext(sid);
  }
  for (const topic of Object.keys(TOPICS)) {
    const { count } = await api.draw(sid, topic);
    assert.equal(count, 9);
    await assert.rejects(api.pick(sid, 9), {status:409});
    const r = await api.pick(sid, 8);
    assert.equal(decodeResult('#r/' + r.share_id).base_reading, r.base_reading);
    await assert.rejects(api.pick(sid, 8), {status:409});
  }
  const next = await api.quizStart();
  await assert.rejects(api.quizNext(sid), {status:410});
  assert.ok((await api.quizAnswer(next.sid, null)).timed_out);
});

test('classic draws do not repeat a card', async () => {
  for (const mode of ['one','three']) {
    const cards = await api.classic(mode);
    assert.equal(cards.length, mode === 'one' ? 1 : 3);
    assert.equal(new Set(cards.map(c => c.id)).size, cards.length);
    for (const c of cards) assert.ok(classicMeaning(c).length > 10);
  }
});
