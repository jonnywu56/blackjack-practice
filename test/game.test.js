import test from 'node:test';
import assert from 'node:assert/strict';
import { Round, scoreOf } from '../js/game.js';
import { TRICKY, spotFor, bestFor, dealSpot, nextSpot, record, weakSpots, weightOf, readSpot, labelOf, Tally, chart, chartKey, drillRound, playOut } from '../js/trainer.js';
import { merge, Store } from '../js/store.js';

function seeded(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const c = (rank, suit = 0) => ({ rank, suit });
// rng that draws the named ranks in order from the shoe as it stands.
function rigged(player, up, ranks) {
  const r = new Round({ cards: { player, up: c(up) }, rng: seeded(1) });
  r.dealer = [r.dealer[0], c(ranks.shift())];
  r.draw = () => c(ranks.shift());
  return r;
}

test('perfect play in the game loses what the engine predicts', () => {
  const rng = seeded(7);
  const N = 400000;
  let net = 0, sq = 0;
  for (let i = 0; i < N; i++) {
    const r = new Round({ rng });
    r.insure(false);
    while (r.phase === 'play') r.act(spotFor(r.hand.cards, r.up, r.legal(), true).best);
    net += r.net; sq += r.net ** 2;
  }
  const mean = net / N, se = Math.sqrt((sq / N) / N);
  console.log('simulated', mean, '+/-', se);
  assert.ok(Math.abs(mean + 0.0058) < 3 * se);
});

test('payouts', () => {
  let r = new Round({ cards: { player: [c(1), c(13)], up: c(5) } });
  assert.equal(r.phase, 'done'); assert.equal(r.net, 1.5);

  r = rigged([c(6), c(5)], 6, [10, 10, 10]); // double 11 to 21, dealer busts
  r.act('D'); assert.equal(r.net, 2);

  r = rigged([c(10), c(6)], 10, [10]);
  r.act('R'); assert.equal(r.net, -0.5); assert.equal(r.dealer.length, 2);

  r = rigged([c(8), c(8, 1)], 6, [10, 3, 10, 10, 10]); // split, double 11, stay on 18
  r.act('P'); assert.equal(r.hands.length, 2); assert.ok(!r.legal().includes('R'));
  r.act('D'); r.act('S'); assert.equal(r.net, 3);

  r = rigged([c(1), c(1, 1)], 6, [10, 10, 5, 10]); // split aces: one card, 21 pays even
  r.act('P'); assert.equal(r.phase, 'done'); assert.equal(r.net, 2);
});

test('insurance', () => {
  const deal = (hole, player = [c(10), c(9)]) => {
    const r = new Round({ cards: { player, up: c(1) } });
    assert.equal(r.phase, 'insurance');
    r.dealer[1] = c(hole);
    return r;
  };
  let r = deal(13); r.insure(true); assert.equal(r.net, 0); assert.equal(r.phase, 'done');
  r = deal(13); r.insure(false); assert.equal(r.net, -1);
  r = deal(6); r.insure(true); assert.equal(r.insuranceNet, -0.5); assert.equal(r.phase, 'play');
  r = deal(13, [c(1, 1), c(12)]); r.insure(true); assert.equal(r.net, 1); // even money
  r = deal(6, [c(1, 1), c(12)]); r.insure(true); assert.equal(r.net, 1);
});

test('every challenge spot deals the hand it names', () => {
  assert.equal(new Set(TRICKY).size, TRICKY.length);
  for (const key of TRICKY) for (let i = 0; i < 20; i++) {
    const { kind, n, up, late } = readSpot(key);
    const { player, up: upCard } = dealSpot(key);
    const s = scoreOf(player);
    if (kind !== 'p') assert.deepEqual([s.total, s.soft], [n, kind === 's'], key);
    assert.equal(Math.min(upCard.rank, 10), up);
    const spot = spotFor(player, up, late ? 'HS' : 'HSDR' + (kind === 'p' ? 'P' : ''), true);
    assert.equal(spot.key, key); assert.equal(spot.best, bestFor(key, true));
    assert.ok(labelOf(key));
  }
});

test('challenge hands play out to the payout shown', () => {
  const rng = seeded(21);
  for (const key of ['h16-10', 's18-3', 'p8-6', 'h11-1', 'h16m-10']) {
    const N = 20000;
    for (const move of drillRound(key, true, rng).legal()) {
      let net = 0, sq = 0, ev;
      for (let i = 0; i < N; i++) {
        const r = drillRound(key, true, rng);
        const spot = spotFor(r.hand.cards, r.up, r.legal(), true);
        assert.equal(spot.key, key);
        ev = spot.ev[move];
        r.act(move);
        playOut(r);
        assert.equal(r.phase, 'done');
        net += r.net; sq += r.net ** 2;
      }
      const mean = net / N, se = Math.sqrt((sq / N - mean ** 2) / N);
      assert.ok(Math.abs(mean - ev) <= 4 * se + 0.005, `${key} ${move}: ${mean} vs ${ev}`);
    }
  }
});

test('missed spots come up more, then fade once fixed', () => {
  let e = record(undefined, false);
  assert.ok(weightOf(e) > weightOf(undefined));
  const listed = (...answers) => weakSpots({ 'h16-10': answers.reduce((s, right) => record(s, right), undefined) }).length;
  assert.equal(listed(true), 0);
  assert.equal(listed(false), 1, 'one miss lists it');
  assert.equal(listed(false, true), 1);
  assert.equal(listed(false, true, true), 0, 'two right in a row clears it');
  assert.equal(listed(false, true, false, true), 1, 'a miss in between starts again');
  assert.equal(listed(false, true, true, false), 1);
  const twice = record(e, false);
  for (let i = 0; i < 500; i++) assert.notEqual(nextSpot({ insurance: twice }), 'insurance');
  const stats = { 'h12-3': e };
  const rng = seeded(3);
  let seen = 0;
  for (let i = 0; i < 5000; i++) seen += nextSpot(stats, [], rng) === 'h12-3';
  assert.ok(seen > 5000 * 3 / TRICKY.length, String(seen));
  for (let i = 0; i < 5; i++) e = record(e, true);
  assert.equal(weakSpots({ 'h12-3': e }).length, 0);
  assert.ok(weightOf(e) < 1); assert.equal(e.miss, 1); assert.equal(e.n, 6);
});

test('a saved round carries on exactly where it was', () => {
  const rng = seeded(5);
  for (let i = 0; i < 3000; i++) {
    let r = new Round({ rng });
    for (;;) {
      const before = r.save();
      r = Round.restore(JSON.parse(JSON.stringify(before)));
      assert.deepEqual(r.save(), before);
      const onTable = r.dealer.length + r.hands.reduce((n, h) => n + h.cards.length, 0);
      assert.equal(r.shoe.length + onTable, 312);
      if (r.phase === 'done') break;
      if (r.phase === 'insurance') r.insure(rng() < 0.5);
      else { const m = r.legal(); r.act(m.includes('P') ? 'P' : m[Math.floor(rng() * m.length)]); }
    }
  }
});

test('the chart covers every hand, with the right fallbacks', () => {
  const cells = (h17) => new Map(chart(h17).flatMap(({ rows }) => rows.flatMap((r) => r.cells)).map((c) => [c.key, c.move + c.other.toLowerCase()]));
  const hits = cells(true), stands = cells(false);
  assert.equal(hits.size, 290);
  const want = { 'h16-10': 'Rh', 'h17-1': 'Rs', 'p8-1': 'Rp', 's18-2': 'Ds', 's18-9': 'H', 's19-6': 'Ds', 'h11-1': 'Dh', 'h12-4': 'S', 'p9-7': 'S' };
  for (const key in want) assert.equal(hits.get(key), want[key], key);
  const wantS17 = { 'h17-1': 'S', 'p8-1': 'P', 's18-2': 'S', 's19-6': 'S', 'h11-1': 'H', 'h15-1': 'H' };
  for (const key in wantS17) assert.equal(stands.get(key), wantS17[key], key);
  assert.equal([...hits].filter(([k, v]) => v !== stands.get(k)).length, 6);
  const rng = seeded(9);
  for (let i = 0; i < 5000; i++) {
    const r = new Round({ rng }); r.insure(false);
    while (r.phase === 'play') {
      const m = r.legal(); const { key, best } = spotFor(r.hand.cards, r.up, m, true);
      assert.ok(hits.get(chartKey(key))?.toUpperCase().includes(best), key);
      r.act(m.includes('P') ? 'P' : m[Math.floor(rng() * m.length)]);
    }
  }
});

test('the score counts hands, not decisions', () => {
  const t = new Tally();
  t.decide(false); t.decide(true); // hit 16 against 10, then stay on 19
  assert.deepEqual([t.right, t.hands], [0, 0], 'nothing until the hand ends');
  t.finish(); assert.deepEqual([t.right, t.hands], [0, 1]);
  t.decide(true); t.decide(true); t.finish(); assert.deepEqual([t.right, t.hands], [1, 2]);
  t.finish(); // dealt a blackjack: nothing to decide
  t.decide(true); t.decide(true, true); t.finish(); // hint turned on midway
  t.decide(false); t.start(); // left the hand for another mode
  assert.deepEqual([t.right, t.hands], [1, 2]);
});

test('grading agrees with the weak spots list on every hand that can come up', () => {
  const rng = seeded(11);
  for (const h17 of [true, false]) for (let i = 0; i < 20000; i++) {
    const r = new Round({ h17, rng });
    r.insure(false);
    while (r.phase === 'play') {
      const moves = r.legal();
      const spot = spotFor(r.hand.cards, r.up, moves, h17);
      assert.equal(bestFor(spot.key, h17), spot.best, spot.key);
      r.act(moves.includes('P') ? 'P' : moves[Math.floor(rng() * moves.length)]);
    }
  }
});

test('a failed save is kept and sent later', async () => {
  const saved = {};
  let fail = false, next;
  globalThis.claude = { use: async (n) => (n === 'user' ? { id: async () => 'me' } : {
    collection: () => ({
      onSnapshot: (f) => { next = f; },
      doc: (id) => ({ set: async (d) => { if (fail) throw { code: 'unavailable' }; saved[id] = d; } }),
    }),
  }) };
  const wait = () => new Promise((r) => setTimeout(r, 5));
  const deliver = () => next({ metadata: { fromCache: false }, docs: Object.entries(saved).map(([id, d]) => ({ id, data: () => d })) });
  const s = new Store(() => {});
  await s.connect(); deliver();
  fail = true; s.answer('h12-3', false); await wait();
  assert.equal(s.synced, false);
  s.answer('h12-3', true); fail = false; deliver(); await wait();
  assert.deepEqual([saved['h12-3'].n, saved['h12-3'].recent], [2, '01']);
  delete globalThis.claude;
});

test('stats from two devices merge, and a reset sticks', () => {
  const a = { 'h16-10': { n: 3, t: 30 }, 's18-9': { n: 1, t: 5 } };
  const b = { 'h16-10': { n: 2, t: 20 }, insurance: { n: 1, t: 40 } };
  assert.deepEqual(merge(a, b), { ...b, ...a });
  assert.deepEqual(merge(a, b, 25), { 'h16-10': a['h16-10'], insurance: b.insurance });
  assert.deepEqual(merge({ zzz: { n: 1, t: 50 }, 'h9-2': null }, {}), {}, 'damaged entries are dropped');
});

test('answers given before the first sync add to what is already saved', async () => {
  const saved = { 'h16-10': { n: 4, miss: 2, recent: '0101', t: 100 } };
  let deliver;
  const snap = () => ({ metadata: { fromCache: false }, docs: Object.entries(saved).map(([id, d]) => ({ id, data: () => d })) });
  globalThis.claude = { use: async (n) => (n === 'user' ? { id: async () => 'me' } : {
    collection: () => ({
      onSnapshot: (next) => { deliver = () => next(snap()); },
      doc: (id) => ({ set: async (d) => { saved[id] = d; } }),
    }),
  }) };
  const s = new Store(() => {});
  await s.connect();
  s.answer('h16-10', true);
  deliver();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(saved['h16-10'].n, 5);
  assert.equal(saved['h16-10'].recent, '01011');
  s.reset(); deliver(); await new Promise((r) => setTimeout(r, 5)); deliver();
  assert.deepEqual(s.stats, {});
  delete globalThis.claude;
});
