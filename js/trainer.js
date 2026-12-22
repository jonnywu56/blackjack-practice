// Names each decision, grades it, and picks what to practise next.
//
// A spot key is hand-upcard: h16-10 is hard 16 against 10, s18-1 is soft 18
// against an ace, p8-9 is a pair of eights. An "m" (h16m-10) marks the same
// hand when the chart's move is no longer allowed, such as 16 after hitting.
import { values, bestOf, handOf } from './engine.js';
import { Round, valueOf } from './game.js';

const RECENT = 5;   // tries remembered per spot, so this many right in a row clears it
const STRUGGLE = 2; // misses among those before a spot counts as weak

const SPOT = /^([hsp])(\d+)(m?)-(\d+)$/;
export const isSpot = (key) => key === 'insurance' || SPOT.test(key);

export function readSpot(key) {
  const [, kind, n, late, up] = key.match(SPOT);
  const hand = kind === 'p'
    ? { ...handOf([+n, +n]), pair: +n }
    : { total: +n, soft: kind === 's', pair: 0 };
  return { kind, n: +n, late: !!late, up: +up, hand };
}

export const upName = (up) => (up === 1 ? 'A' : up);

export function labelOf(key) {
  const { kind, n, late, up } = readSpot(key);
  const hand = kind === 'p' ? `${upName(n)},${upName(n)}` : `${kind === 's' ? 'Soft' : 'Hard'} ${n}`;
  return `${hand} vs ${upName(up)}${late ? ', later in hand' : ''}`;
}

export function bestFor(key, h17) {
  const { kind, late, up, hand } = readSpot(key);
  const moves = (late ? 'HS' : 'HSDR') + (kind === 'p' ? 'P' : '');
  return bestOf(values(hand, up, moves, h17));
}

// The whole strategy chart. A cell is the best move and what to do instead when
// the rules don't allow it: Ds is double, otherwise stay.
export const DEALER = [2, 3, 4, 5, 6, 7, 8, 9, 10, 1];

export function chart(h17) {
  const row = (kind, n, name) => ({
    name,
    cells: DEALER.map((up) => {
      const key = `${kind}${n}-${up}`;
      const move = bestFor(key, h17);
      const other = 'DR'.includes(move) ? bestFor(`${kind}${n}m-${up}`, h17) : '';
      return { key, move, other };
    }),
  });
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  return [
    { title: 'Hard hands', rows: [row('h', 8, '5–8'), ...range(9, 17).map((n) => row('h', n, `${n}`)), row('h', 18, '18+')] },
    { title: 'Soft hands', rows: range(13, 20).map((n) => row('s', n, `A,${n - 11}`)) },
    { title: 'Pairs', rows: [1, ...range(2, 10)].map((n) => row('p', n, `${upName(n)},${upName(n)}`)) },
  ];
}

// The chart cell a spot belongs to.
export function chartKey(key) {
  const { kind, n, up } = readSpot(key);
  return `${kind}${kind === 'h' ? Math.min(Math.max(n, 8), 18) : n}-${up}`;
}

// The spot a player faces, with the value of every allowed move.
export function spotFor(cards, up, legal, h17) {
  const ranks = cards.map(valueOf);
  const pair = legal.includes('P') ? ranks[0] : 0;
  const hand = { ...handOf(ranks), pair };
  const ev = values(hand, up, legal, h17);
  const best = bestOf(ev);
  const name = pair ? `p${pair}` : (hand.soft ? 's' : 'h') + hand.total;
  const key = `${name}-${up}`;
  return { key: bestFor(key, h17) === best ? key : `${name}m-${up}`, ev, best };
}

// The spots people rarely see or often get wrong: [hand, dealer upcards].
const TRICKY = [
  ['h9', 2, 3, 7], ['h10', 9, 10, 1], ['h11', 10, 1], ['h12', 2, 3, 4], ['h13', 2, 3],
  ['h15', 7, 9, 10, 1], ['h16', 7, 8, 9, 10, 1], ['h17', 1],
  ['s13', 4, 5, 6], ['s14', 4, 5], ['s15', 3, 4, 5], ['s16', 3, 4, 6], ['s17', 2, 3, 6, 7],
  ['s18', 2, 3, 6, 7, 8, 9, 10, 1], ['s19', 5, 6],
  ['p1', 10, 1], ['p2', 2, 3, 7, 8], ['p3', 2, 3, 7, 8], ['p4', 4, 5, 6, 7], ['p5', 5, 9, 10],
  ['p6', 2, 6, 7], ['p7', 7, 8, 10], ['p8', 9, 10, 1], ['p9', 6, 7, 8, 9, 10, 1], ['p10', 5, 6],
  ['h16m', 9, 10, 1], ['s18m', 3, 6], ['h11m', 6],
].flatMap(([hand, ...ups]) => ups.map((up) => `${hand}-${up}`));
export { TRICKY };

// Stats per spot: { n: tries, miss: total misses, recent: '101' (1 = right), t }.
export function record(entry, right, t = Date.now()) {
  const { n = 0, miss = 0, recent = '' } = entry ?? {};
  return { n: n + 1, miss: miss + (right ? 0 : 1), recent: (recent + (right ? 1 : 0)).slice(-RECENT), t };
}

// Counts whole hands: one is right only if every decision in it was. Hands
// with no decision, or played with the hint showing, are left out.
export class Tally {
  constructor({ hands = 0, right = 0 } = {}) { this.hands = hands; this.right = right; this.start(); }
  start() { this.decisions = 0; this.missed = false; this.hinted = false; }
  decide(right, hinted) {
    this.decisions++;
    if (!right) this.missed = true;
    if (hinted) this.hinted = true;
  }
  finish() {
    if (this.decisions && !this.hinted) {
      this.hands++;
      if (!this.missed) this.right++;
    }
    this.start();
  }
}

const recentMisses = (entry) => [...(entry?.recent ?? '')].filter((c) => c === '0').length;

// Spots missed at least `misses` times lately, worst first.
export function weakSpots(stats, misses = STRUGGLE) {
  return Object.entries(stats)
    .filter(([, e]) => recentMisses(e) >= misses)
    .sort(([, a], [, b]) => recentMisses(b) - recentMisses(a) || b.miss / b.n - a.miss / a.n || b.t - a.t);
}

// The weak spots, and separately the spots with a single recent miss.
export function missedSpots(stats) {
  const weak = weakSpots(stats);
  return { weak, once: weakSpots(stats, 1).slice(weak.length) };
}

export function weightOf(entry) {
  const misses = recentMisses(entry);
  if (misses) return 1 + 3 * misses;
  return entry?.n >= 3 ? 0.4 : 1;
}

// A real round that opens on a spot, past any dealer blackjack.
export function drillRound(key, h17, rng = Math.random) {
  for (;;) {
    const round = new Round({ h17, rng, cards: dealSpot(key, rng) });
    round.insure(false);
    if (round.phase === 'play') return round;
  }
}

// Finishes a round with the best move every time.
export function playOut(round) {
  while (round.phase === 'play') {
    round.act(spotFor(round.hand.cards, round.up, round.legal(), round.h17).best);
  }
}

const pick = (list, rng) => list[Math.floor(rng() * list.length)];

// Two cards for a normal spot, three for a "later in the hand" one.
export function dealSpot(key, rng = Math.random) {
  const { kind, n, late, up } = readSpot(key);
  const options = [];
  if (kind === 'p' && !late) options.push([n, n]);
  if (kind === 's' && !late) options.push([1, n - 11]);
  if (kind === 's' && late) {
    for (let a = 1; a <= 10; a++) if (n - 11 - a >= a) options.push([1, a, n - 11 - a]);
  }
  if (kind === 'h') {
    for (let a = 2; a <= 10; a++) {
      if (!late && n - a > a && n - a <= 10) options.push([a, n - a]);
      for (let b = a; late && b <= 10; b++) if (n - a - b >= b && n - a - b <= 10) options.push([a, b, n - a - b]);
    }
  }
  if (!options.length) return null;
  const used = new Set();
  const card = (v) => {
    for (;;) {
      const c = { rank: v === 10 ? 10 + Math.floor(rng() * 4) : v, suit: Math.floor(rng() * 4) };
      const id = `${c.rank}/${c.suit}`;
      if (!used.has(id)) { used.add(id); return c; }
    }
  };
  const player = pick(options, rng).map(card);
  if (rng() < 0.5) [player[0], player[1]] = [player[1], player[0]];
  return { player, up: card(up) };
}

// Tricky spots plus anything missed even once, leaning towards recent misses.
export function nextSpot(stats, avoid = [], rng = Math.random) {
  const missed = weakSpots(stats, 1).map(([key]) => key)
    .filter((key) => key !== 'insurance' && dealSpot(key)); // Challenge has no insurance
  const pool = [...new Set([...TRICKY, ...missed])].filter((key) => !avoid.includes(key));
  let at = rng() * pool.reduce((sum, key) => sum + weightOf(stats[key]), 0);
  for (const key of pool) if ((at -= weightOf(stats[key])) < 0) return key;
  return pool[pool.length - 1];
}
