import test from 'node:test';
import assert from 'node:assert/strict';
import { values, bestOf, handOf, dealerOdds, INSURANCE_EV } from '../js/engine.js';

// Published 6-deck chart: double after split, late surrender.
// Columns are dealer 2 3 4 5 6 7 8 9 10 A.
const HARD = {
  5: 'HHHHHHHHHH', 6: 'HHHHHHHHHH', 7: 'HHHHHHHHHH', 8: 'HHHHHHHHHH',
  9: 'HDDDDHHHHH', 10: 'DDDDDDDDHH', 11: 'DDDDDDDDDD', 12: 'HHSSSHHHHH',
  13: 'SSSSSHHHHH', 14: 'SSSSSHHHHH', 15: 'SSSSSHHHRR', 16: 'SSSSSHHRRR',
  17: 'SSSSSSSSSR', 18: 'SSSSSSSSSS', 19: 'SSSSSSSSSS',
};
const SOFT = {
  13: 'HHHDDHHHHH', 14: 'HHHDDHHHHH', 15: 'HHDDDHHHHH', 16: 'HHDDDHHHHH',
  17: 'HDDDDHHHHH', 18: 'DDDDDSSHHH', 19: 'SSSSDSSSSS', 20: 'SSSSSSSSSS',
};
const PAIRS = {
  1: 'PPPPPPPPPP', 2: 'PPPPPPHHHH', 3: 'PPPPPPHHHH', 4: 'HHHPPHHHHH',
  5: 'DDDDDDDDHH', 6: 'PPPPPHHHHH', 7: 'PPPPPPHHHH', 8: 'PPPPPPPPPR',
  9: 'PPPPPSPPSS', 10: 'SSSSSSSSSS',
};
// Where a dealer who stands on soft 17 changes the play.
const S17 = { 'h11-1': 'H', 'h15-1': 'H', 'h17-1': 'S', 's18-2': 'S', 's19-6': 'S', 'p8-1': 'P' };

for (const h17 of [true, false]) {
  test(`best moves match the published chart, h17=${h17}`, () => {
    const wrong = [];
    const check = (name, hand, moves, row) => [...row].forEach((want, i) => {
      const up = i === 9 ? 1 : i + 2;
      const key = `${name}-${up}`;
      if (!h17 && S17[key]) want = S17[key];
      const ev = values(hand, up, moves, h17);
      if (bestOf(ev) !== want) wrong.push(`${key}: want ${want}, got ${JSON.stringify(ev)}`);
    });
    for (const t in HARD) check('h' + t, { total: +t, soft: false }, 'HSDR', HARD[t]);
    for (const t in SOFT) check('s' + t, { total: +t, soft: true }, 'HSDR', SOFT[t]);
    for (const r in PAIRS) check('p' + r, { ...handOf([+r, +r]), pair: +r }, 'HSDPR', PAIRS[r]);
    assert.deepEqual(wrong, []);
  });
}

test('dealer odds add up to 1', () => {
  for (let up = 1; up <= 10; up++) {
    assert.ok(Math.abs(dealerOdds(up, true).reduce((a, b) => a + b) - 1) < 1e-9);
  }
});

test('16 against 10 is about -0.54 whether you hit or stay', () => {
  const ev = values({ total: 16, soft: false }, 10, 'HS');
  assert.ok(Math.abs(ev.H + 0.54) < 0.005 && Math.abs(ev.S + 0.54) < 0.005, JSON.stringify(ev));
});

test('insurance loses about 7%', () => assert.ok(Math.abs(INSURANCE_EV + 0.074) < 0.001));

test('perfect play costs about half a percent overall', () => {
  const n = (r) => (r === 10 ? 96 : 24);
  const shoe = { N: 312 };
  let edge = 0;
  for (let a = 1; a <= 10; a++) for (let b = 1; b <= 10; b++) for (let up = 1; up <= 10; up++) {
    const left = (r, ...seen) => n(r) - seen.filter((s) => s === r).length;
    const p = (n(a) / shoe.N) * (left(b, a) / 311) * (left(up, a, b) / 310);
    const hole = up === 1 ? 10 : up === 10 ? 1 : 0;
    const dealerBJ = hole ? left(hole, a, b, up) / 309 : 0;
    const hand = { ...handOf([a, b]), pair: a === b ? a : 0 };
    let ev;
    if (hand.total === 21) ev = (1 - dealerBJ) * 1.5;
    else {
      const v = values(hand, up, a === b ? 'HSDPR' : 'HSDR');
      ev = -dealerBJ + (1 - dealerBJ) * v[bestOf(v)];
    }
    edge += p * ev;
  }
  console.log('player edge', edge);
  assert.ok(edge < -0.004 && edge > -0.007, String(edge));
});
