import { MOVES, INSURANCE_EV } from './engine.js';
import { Round, scoreOf, valueOf } from './game.js';
import { spotFor, bestFor, labelOf, dealSpot, nextSpot, readSpot, weakSpots, Tally } from './trainer.js';
import { Store, loadSettings, saveSettings } from './store.js';

const $ = (id) => document.getElementById(id);
const settings = loadSettings({
  mode: 'random', hint: false, payouts: false, h17: true, bank: 0, bestStreak: 0,
});
const store = new Store(() => renderWeak());

let round;          // random mode: the Round being played
let drill;          // challenge mode: { key, player, up, legal, answered }
let last = null;    // the decision just graded
let recentKeys = []; // challenge spots not to repeat yet
let streak = 0;
const tallies = { random: new Tally(), challenge: new Tally() }; // since the page opened

const isDrill = () => settings.mode === 'challenge';
const signed = (n, digits = 2) => {
  const text = Math.abs(n).toFixed(digits);
  return Number(text) === 0 ? text : (n < 0 ? '−' : '+') + text;
};
const units = (n) => signed(n, Number.isInteger(n) ? 0 : 1);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---- Play ----

function deal() {
  last = null;
  tallies[settings.mode].start();
  if (isDrill()) {
    const key = nextSpot(store.stats, recentKeys);
    recentKeys = [...recentKeys, key].slice(-6);
    const { late, kind } = readSpot(key);
    drill = { ...dealSpot(key), legal: late ? 'HS' : `HSDR${kind === 'p' ? 'P' : ''}`, answered: false };
  } else {
    round = new Round({ h17: settings.h17 });
    if (round.phase === 'done') bankRound();
  }
  render();
}

function bankRound() {
  tallies.random.finish();
  settings.bank += round.net;
  saveSettings(settings);
}

const phase = () => (isDrill() ? (drill.answered ? 'done' : 'play') : round.phase);
const legal = () => (isDrill() ? (drill.answered ? '' : drill.legal) : round.legal());

function currentSpot() {
  if (phase() !== 'play') return null;
  return isDrill()
    ? spotFor(drill.player, valueOf(drill.up), drill.legal, settings.h17)
    : spotFor(round.hand.cards, round.up, round.legal(), settings.h17);
}

function grade(key, right, details) {
  last = { key, right, counted: !settings.hint, ...details };
  tallies[settings.mode].decide(right, settings.hint);
  if (!last.counted) return;
  if (isDrill()) {
    streak = right ? streak + 1 : 0;
    settings.bestStreak = Math.max(settings.bestStreak, streak);
    saveSettings(settings);
  }
  store.answer(key, right);
}

function act(move) {
  if (!legal().includes(move)) return;
  const spot = currentSpot();
  grade(spot.key, move === spot.best, { ...spot, move });
  if (isDrill()) {
    drill.answered = true;
    tallies.challenge.finish();
  }
  else {
    round.act(move);
    if (round.phase === 'done') bankRound();
  }
  render();
}

function insure(yes) {
  if (phase() !== 'insurance') return;
  grade('insurance', !yes, {});
  round.insure(yes);
  if (round.phase === 'done') bankRound();
  render();
}

// ---- Draw ----

const RANKS = ['', 'A', 2, 3, 4, 5, 6, 7, 8, 9, 10, 'J', 'Q', 'K'];
const SUITS = ['♠', '♥', '♦', '♣'];
const SUIT_NAMES = ['spades', 'hearts', 'diamonds', 'clubs'];

function cardNode(card) {
  const node = el('div', 'card');
  node.setAttribute('role', 'img');
  if (!card) {
    node.classList.add('back');
    node.setAttribute('aria-label', 'Face-down card');
    return node;
  }
  node.setAttribute('aria-label', `${RANKS[card.rank]} of ${SUIT_NAMES[card.suit]}`);
  if (card.suit === 1 || card.suit === 2) node.classList.add('red');
  node.append(el('b', '', RANKS[card.rank]), SUITS[card.suit] + '\uFE0E');
  return node;
}

// Keep cards already on the table so only new ones animate.
function setCards(box, cards) {
  const ids = cards.map((c) => (c ? `${c.rank}/${c.suit}` : 'back'));
  const old = (box.dataset.ids ?? '').split(' ').filter(Boolean);
  let same = 0;
  while (same < ids.length && ids[same] === old[same]) same++;
  while (box.children.length > same) box.lastChild.remove();
  cards.slice(same).forEach((c) => box.append(cardNode(c)));
  box.dataset.ids = ids.join(' ');
}

function totalText(cards) {
  const { total, soft } = scoreOf(cards);
  return `${soft && total < 21 ? 'Soft ' : ''}${total}`;
}

function renderTable() {
  const done = !isDrill() && round.phase === 'done';
  const dealer = isDrill() ? [drill.up, null] : done ? round.dealer : [round.dealer[0], null];
  setCards($('dealer'), dealer);
  $('dealer-total').textContent = `Dealer ${done ? totalText(dealer) : `shows ${RANKS[dealer[0].rank]}`}`;
  $('rule').textContent = `Dealer ${settings.h17 ? 'hits' : 'stands on'} soft 17. Insurance pays 2 to 1.`;

  const hands = isDrill() ? [{ cards: drill.player, bet: 1 }] : round.hands;
  const box = $('hands');
  box.classList.toggle('many', hands.length > 1);
  while (box.children.length > hands.length) box.lastChild.remove();
  hands.forEach((hand, i) => {
    let node = box.children[i];
    if (!node) {
      node = el('div', 'hand');
      node.append(el('div', 'cards'), el('p', 'total'));
      box.append(node);
    }
    node.classList.toggle('active', !isDrill() && round.phase === 'play' && i === round.active);
    setCards(node.children[0], hand.cards);
    let text = totalText(hand.cards);
    if (hand.bet === 2) text += ', doubled';
    if (hand.result) text += ` · ${hand.result} ${units(hand.net)}`;
    node.children[1].textContent = text;
  });
}

// The rows of buttons share one place, so ignore a tap that lands just after
// they swap: it was meant for the button that used to be there.
let row, swappedAt = 0;
$('actions').addEventListener('click', (e) => {
  if (e.detail > 0 && performance.now() - swappedAt < 350) e.stopPropagation();
}, true);

function renderActions(spot) {
  const now = phase();
  if (row !== now) [row, swappedAt] = [now, performance.now()];
  const hadFocus = $('actions').contains(document.activeElement);
  $('moves').hidden = now !== 'play';
  $('insurance').hidden = now !== 'insurance';
  $('after').hidden = now !== 'done';
  const allowed = legal();
  for (const button of $('moves').children) {
    button.disabled = !allowed.includes(button.dataset.move);
    button.classList.toggle('best', settings.hint && spot?.best === button.dataset.move);
  }
  $('insure-no').classList.toggle('best', settings.hint);
  if (now === 'done' && hadFocus) $('next').focus();
}

function renderFeedback(spot) {
  const box = $('feedback');
  box.className = last ? (last.right ? 'right' : 'wrong') : '';
  box.replaceChildren();
  const say = (title, text) => box.append(el('strong', '', title), el('p', '', text));

  if (!last) {
    if (phase() === 'insurance') say('Insurance?', 'The dealer shows an ace. It costs half your bet.');
    else if (phase() === 'done') say('Nothing to decide', 'That hand was over as soon as it was dealt.');
    else say('Your move', isDrill() ? 'One decision per hand. Pick the best play.' : 'Every decision gets checked as you go.');
  } else if (last.key === 'insurance') {
    const cost = `Insurance loses about ${Math.abs(INSURANCE_EV * 100).toFixed(0)}% of what you put on it.`;
    say(last.right ? 'Right, skip insurance' : 'Skip insurance', cost);
  } else {
    const name = labelOf(last.key);
    if (last.right) say(`Right: ${MOVES[last.move]}`, name);
    else {
      const cost = last.ev[last.best] - last.ev[last.move];
      const amount = cost < 0.005 ? 'less than 0.01' : cost.toFixed(2);
      say(`Miss: ${MOVES[last.best]} was best`, `${name}. ${MOVES[last.move]} cost you ${amount} units on average.`);
    }
  }
  if (last && !last.counted) box.append(el('p', '', 'Not counted, because the hint was on.'));

  // Before you act, payouts would give the answer away, so they need the hint on.
  const shown = settings.hint && spot ? spot : last?.ev ? last : null;
  const table = $('payout-table');
  table.hidden = !settings.payouts || !shown;
  if (table.hidden) return;
  table.replaceChildren(...Object.entries(shown.ev).sort((a, b) => b[1] - a[1]).map(([move, ev]) => {
    const row = el('div', `pay${move === shown.best ? ' top' : ''}`);
    const bar = el('span', 'bar');
    const fill = el('i', ev > 0 ? 'up' : '');
    const width = Math.min(Math.abs(ev), 1) * 50;
    fill.style.width = `${width}%`;
    fill.style.left = `${ev > 0 ? 50 : 50 - width}%`;
    bar.append(fill);
    row.append(el('span', '', MOVES[move]), bar, el('span', '', signed(ev)));
    return row;
  }));
  table.append(el('p', '', `${labelOf(shown.key)}: average units won or lost per 1 unit bet.`));
}

function renderTally() {
  const parts = isDrill()
    ? [`Streak ${streak}`, `Best ${settings.bestStreak}`]
    : [`${units(settings.bank)} unit${Math.abs(settings.bank) === 1 ? '' : 's'}`];
  const { hands, right } = tallies[settings.mode];
  if (hands) parts.push(`${right} of ${hands} hand${hands === 1 ? '' : 's'} played right`);
  $('tally').textContent = parts.join(' · ');
}

function renderWeak() {
  const list = weakSpots(store.stats);
  const box = $('weak');
  box.replaceChildren(...list.slice(0, 8).map(([key, e]) => {
    const row = el('div', 'weak');
    row.append(el('b', '', labelOf(key)), el('b', '', MOVES[bestFor(key, settings.h17)]),
      el('small', '', `${e.n - e.miss} of ${e.n} right`));
    return row;
  }));
  if (!list.length) box.append(el('p', '', 'None right now. A hand you miss twice shows up here until you get it right a few times in a row.'));
  if (list.length > 8) box.append(el('p', '', `And ${list.length - 8} more.`));
  const ins = store.stats.insurance;
  if (ins?.miss) box.append(el('p', '', `Insurance: declined ${ins.n - ins.miss} of ${ins.n} times.`));
  $('saved').textContent = store.synced ? 'Synced across your devices' : 'Saved in this browser';
}

function render() {
  const spot = currentSpot();
  $('mode-random').setAttribute('aria-pressed', !isDrill());
  $('mode-challenge').setAttribute('aria-pressed', isDrill());
  for (const id of ['hint', 'payouts', 'h17']) $(id).checked = settings[id];
  renderTally();
  renderTable();
  renderActions(spot);
  renderFeedback(spot);
}

// ---- Controls ----

for (const mode of ['random', 'challenge']) {
  $(`mode-${mode}`).addEventListener('click', () => {
    if (settings.mode === mode) return;
    settings.mode = mode;
    saveSettings(settings);
    deal();
  });
}
for (const id of ['hint', 'payouts', 'h17']) {
  $(id).addEventListener('change', (e) => {
    settings[id] = e.target.checked;
    saveSettings(settings);
    if (id === 'h17') { renderWeak(); deal(); } else render();
  });
}
$('moves').addEventListener('click', (e) => {
  const move = e.target.closest('button')?.dataset.move;
  if (move) act(move);
});
$('insure-yes').addEventListener('click', () => insure(true));
$('insure-no').addEventListener('click', () => insure(false));
$('next').addEventListener('click', deal);

let resetTimer;
$('reset').addEventListener('click', (e) => {
  const button = e.target;
  if (!resetTimer) {
    button.textContent = 'Tap again to erase';
    resetTimer = setTimeout(() => { resetTimer = null; button.textContent = 'Reset stats'; }, 4000);
    return;
  }
  clearTimeout(resetTimer);
  resetTimer = null;
  button.textContent = 'Reset stats';
  for (const mode in tallies) tallies[mode] = new Tally();
  Object.assign(settings, { bank: 0, bestStreak: 0 });
  streak = 0;
  saveSettings(settings);
  store.reset();
  renderTally();
});

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const key = e.key.toUpperCase();
  if (e.key === ' ' || e.key === 'Enter') {
    if (phase() !== 'done' || e.target.closest?.('button, input')) return;
    e.preventDefault();
    deal();
  } else if (phase() === 'insurance' && (key === 'Y' || key === 'N')) insure(key === 'Y');
  else if (key in MOVES) act(key);
});

renderWeak();
deal();
store.connect();
