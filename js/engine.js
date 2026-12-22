// Expected value of every blackjack move, and so the best one.
//
// Rules: 6 decks, double any two cards, double after split, late surrender,
// dealer peeks for blackjack, split to 4 hands, split aces get one card each.
// Dealer hits soft 17 unless h17 is false.
//
// Values are net units per 1 unit originally bet, once the dealer is known not
// to have blackjack. Ranks are 1 (ace) to 10. Cards come from a fresh shoe
// minus the dealer's upcard and, for pairs and soft hands, the two cards that
// name the hand (soft 13 is A,2). Hard totals can be made many ways, so there
// only the upcard is removed. A hand's value therefore depends only on its
// name, as on a printed strategy chart.

const DECKS = 6;
const RANKS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function shoeWithout(up, held) {
  const n = [0, ...RANKS.map((r) => DECKS * (r === 10 ? 16 : 4))];
  for (const r of [up, ...held]) n[r]--;
  return n;
}

export function add({ total, soft }, r) {
  if (r === 1 && total + 11 <= 21) return { total: total + 11, soft: true };
  total += r;
  if (total > 21 && soft) return { total: total - 10, soft: false };
  return { total, soft };
}

export const handOf = (ranks) => ranks.reduce(add, { total: 0, soft: false });

export const dealerStands = ({ total, soft }, h17) =>
  total >= 18 || (total === 17 && !(soft && h17));

// Chance of the dealer finishing on 17..21 (by index); index 0 is a bust.
export function dealerOdds(up, h17, held = []) {
  const odds = new Array(22).fill(0);
  const n = shoeWithout(up, held);
  let left = DECKS * 52 - 1 - held.length;
  const blackjackCard = up === 1 ? 10 : up === 10 ? 1 : 0;

  const play = (hand, p, isHole) => {
    if (dealerStands(hand, h17)) {
      odds[hand.total > 21 ? 0 : hand.total] += p;
      return;
    }
    const possible = isHole && blackjackCard ? left - n[blackjackCard] : left;
    for (const r of RANKS) {
      if (!n[r] || (isHole && r === blackjackCard)) continue;
      const chance = p * (n[r] / possible);
      n[r]--; left--;
      play(add(hand, r), chance, false);
      n[r]++; left++;
    }
  };
  play(handOf([up]), 1, true);
  return odds;
}

// Chance of each rank being the player's next card, given no dealer blackjack.
function drawOdds(up, held) {
  const n = shoeWithout(up, held);
  const all = DECKS * 52 - 1 - held.length;
  const bj = up === 1 ? 10 : up === 10 ? 1 : 0;
  return RANKS.map((r) => {
    if (!bj) return [r, n[r] / all];
    if (r === bj) return [r, n[r] / (all - 1)];
    return [r, (n[r] * (1 - 1 / (all - n[bj]))) / (all - 1)];
  });
}

function solve(up, h17, held) {
  const odds = dealerOdds(up, h17, held);
  const draws = drawOdds(up, held);
  const over = (f) => draws.reduce((sum, [r, p]) => sum + p * f(r), 0);
  const memo = new Map();

  const stand = ({ total }) => {
    if (total > 21) return -1;
    let ev = odds[0];
    for (let d = 17; d <= 21; d++) ev += odds[d] * Math.sign(total - d);
    return ev;
  };
  const hit = (hand) => {
    const key = hand.total + (hand.soft ? 's' : 'h');
    if (!memo.has(key)) {
      memo.set(key, over((r) => {
        const next = add(hand, r);
        return next.total > 21 ? -1 : Math.max(stand(next), hit(next));
      }));
    }
    return memo.get(key);
  };
  const double = (hand) => 2 * over((r) => stand(add(hand, r)));
  const play = (hand) => Math.max(stand(hand), hit(hand), double(hand));

  const split = (r) => {
    const one = handOf([r]);
    if (r === 1) return 2 * over((c) => stand(add(one, c)));
    const once = over((c) => play(add(one, c)));
    // Each of the two hands may split once more: 4 hands in all.
    const again = over((c) => {
      const next = play(add(one, c));
      return c === r ? Math.max(next, 2 * once) : next;
    });
    return 2 * again;
  };
  return { stand, hit, double, split };
}

const solved = new Map();
function solver(up, h17, held) {
  const key = `${up}${h17 ? 'h' : 's'}${held}`;
  if (!solved.has(key)) solved.set(key, solve(up, h17, held));
  return solved.get(key);
}

export const MOVES = { H: 'Hit', S: 'Stay', D: 'Double', P: 'Split', R: 'Surrender' };

// hand: { total, soft, pair } where pair is the paired rank, or 0.
// moves: the letters allowed, e.g. 'HSD'. Returns { H: ev, S: ev, ... }.
export function values(hand, up, moves, h17 = true) {
  const held = hand.pair ? [hand.pair, hand.pair]
    : hand.soft && hand.total > 12 ? [1, hand.total - 11] : [];
  const s = solver(up, h17, held);
  const ev = {};
  for (const m of moves) {
    ev[m] = m === 'S' ? s.stand(hand)
      : m === 'H' ? s.hit(hand)
      : m === 'D' ? s.double(hand)
      : m === 'P' ? s.split(hand.pair)
      : -0.5;
  }
  return ev;
}

export const bestOf = (ev) => Object.keys(ev).reduce((a, b) => (ev[b] > ev[a] ? b : a));

// Net units per 1 unit of insurance, with only the dealer's ace seen.
export const INSURANCE_EV = (3 * DECKS * 16) / (DECKS * 52 - 1) - 1;
