import { MOVES, INSURANCE_EV } from './engine.js';
import { Round, scoreOf } from './game.js';
import { spotFor, bestFor, labelOf, nextSpot, drillRound, playOut, weakSpots, Tally, chart, chartKey, DEALER, upName } from './trainer.js';
import { Store, loadSettings, saveSettings, loadHand, saveHand } from './store.js';

const $ = (id) => document.getElementById(id);
const settings = loadSettings({
  mode: 'random', hint: false, weak: true, chart: false, help: false, options: false, payouts: true, h17: true, version: 1,
  scores: { random: { bank: 0, hands: 0, right: 0 }, challenge: { bank: 0, hands: 0, right: 0 } },
});
if (settings.version < 2) settings.payouts = true; // used to be off unless turned on
if (settings.version < 3) { // units used to be kept for Random only
  settings.scores.random.bank = settings.bank ?? 0;
  delete settings.bank;
  delete settings.bestStreak;
}
settings.version = 3;
const store = new Store(() => renderWeak());

// Each mode has its own table, so switching can't be used to get a new hand.
// round: the Round being played. last: the decision just graded, as
// { key, move, best, ev, right, counted, peeked }. waiting: the answer is up and
// the hand isn't over. peeked: what gave this decision away, if anything did.
// tally: hands played right.
const newTable = (mode) => ({ round: null, last: null, waiting: false, peeked: '', tally: new Tally(settings.scores[mode]) });
const tables = { random: newTable('random'), challenge: newTable('challenge') };
const table = () => tables[settings.mode];
let recentKeys = []; // challenge spots not to repeat yet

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
  const t = table();
  t.last = null;
  t.waiting = false;
  t.peeked = '';
  t.tally.start();
  if (isDrill()) {
    const key = nextSpot(store.stats, recentKeys);
    recentKeys = [...recentKeys, key].slice(-6);
    t.round = drillRound(key, settings.h17);
  } else {
    t.round = new Round({ h17: settings.h17 });
    if (t.round.phase === 'done') bankRound();
  }
  render();
}

function bankRound() {
  const { tally, round } = table();
  const score = settings.scores[settings.mode];
  tally.finish();
  score.bank += round.net;
  score.hands = tally.hands;
  score.right = tally.right;
  saveSettings(settings);
}

const phase = () => (table().waiting ? 'answer' : table().round.phase);
const legal = () => (phase() === 'play' ? table().round.legal() : '');

function currentSpot() {
  if (phase() !== 'play') return null;
  const { round } = table();
  return spotFor(round.hand.cards, round.up, round.legal(), round.h17);
}

function grade(key, move, { ev, best }) {
  const right = move === best;
  const { peeked } = table();
  const counted = !peeked;
  table().last = { key, move, ev, best, right, counted, peeked };
  table().tally.decide(right, !counted);
  if (counted) store.answer(key, right);
}

// Plays at once. If the hand goes on, the answer stays up until Continue.
// Challenge asks for one decision, then finishes the hand with the best plays.
function playMove(move) {
  const t = table();
  if (move === 'Y' || move === 'N') t.round.insure(move === 'Y');
  else t.round.act(move);
  if (isDrill()) playOut(t.round);
  t.waiting = t.round.phase !== 'done';
  if (!t.waiting) bankRound();
}

// The one button for moving on: to your next decision, or the next hand.
function carryOn() {
  if (phase() === 'done') deal();
  else if (phase() === 'answer') {
    table().waiting = false;
    table().last = null;
    table().peeked = '';
    render();
  }
}

function act(move) {
  if (!legal().includes(move)) return;
  const spot = currentSpot();
  grade(spot.key, move, spot);
  playMove(move);
  render();
}

// Insurance costs half the bet, so its value is halved to match the others.
const INSURANCE = { ev: { Y: INSURANCE_EV / 2, N: 0 }, best: 'N' };

function insure(move) {
  if (phase() !== 'insurance') return;
  grade('insurance', move, INSURANCE);
  playMove(move);
  render();
}

function switchMode(mode) {
  if (settings.mode === mode) return;
  settings.mode = mode;
  saveSettings(settings);
  if (table().round) render();
  else deal();
}

function keepHands() {
  const saved = {};
  for (const mode in tables) {
    const { round, last, waiting, peeked, tally: { decisions, missed, hinted } } = tables[mode];
    if (round) saved[mode] = { round: round.save(), last, waiting, peeked, tally: { decisions, missed, hinted } };
  }
  saveHand(saved);
}

function restoreHands() {
  const saved = loadHand();
  for (const mode in tables) {
    const hand = mode === 'random' && saved?.round ? saved : saved?.[mode]; // older saves held Random only
    if (!hand) continue;
    try {
      const round = Round.restore(hand.round);
      Object.assign(tables[mode], { round, last: hand.last, waiting: !!hand.waiting && !!hand.last, peeked: hand.peeked ?? '' });
      Object.assign(tables[mode].tally, hand.tally);
    } catch { tables[mode] = newTable(mode); }
  }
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
  const { round } = table();
  const done = round.phase === 'done';
  const dealer = done ? round.dealer : [round.dealer[0], null];
  setCards($('dealer'), dealer);
  $('dealer-total').textContent = `Dealer ${done ? totalText(dealer) : `shows ${RANKS[dealer[0].rank]}`}`;
  $('rule').textContent = `Dealer ${round.h17 ? 'hits' : 'stands on'} soft 17. Insurance pays 2 to 1.`;

  const { hands } = round;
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
    node.classList.toggle('active', round.phase === 'play' && i === round.active);
    setCards(node.children[0], hand.cards);
    let text = totalText(hand.cards);
    if (hand.bet === 2) text += ', doubled';
    if (hand.result) text += ` · ${hand.result} ${units(hand.net)}`;
    node.children[1].textContent = text;
  });
}

// The answered decision stays on the buttons until you carry on.
function renderActions(spot) {
  const { last } = table();
  const now = phase();
  const answer = now === 'answer' || now === 'done' ? last : null;
  const insuring = now === 'insurance' || answer?.key === 'insurance';
  $('moves').hidden = insuring;
  $('insurance').hidden = !insuring;
  $('next').classList.toggle('waiting', now !== 'answer' && now !== 'done');
  $('next').firstChild.data = now === 'answer' ? 'Continue ' : 'Next hand ';

  const allowed = now === 'insurance' ? 'YN' : legal();
  const ev = !settings.payouts ? null
    : answer ? answer.ev
    : !settings.hint ? null // would give the answer away
    : now === 'insurance' ? INSURANCE.ev : spot?.ev;
  // One more decimal when another move would read the same as the best one.
  const texts = Object.values(ev ?? {}).map((n) => signed(n));
  const top = signed(Math.max(...Object.values(ev ?? {})));
  const digits = texts.filter((text) => text === top).length > 1 ? 3 : 2;
  const hinted = settings.hint && !answer && (now === 'insurance' ? INSURANCE.best : spot?.best);
  for (const button of $(insuring ? 'insurance' : 'moves').children) {
    const { move } = button.dataset;
    button.disabled = !allowed.includes(move);
    button.classList.toggle('best', hinted === move);
    button.classList.toggle('good', answer?.best === move);
    button.classList.toggle('bad', answer?.move === move && !answer.right);
    button.querySelector('.ev')?.remove();
    if (ev && move in ev) button.append(el('span', 'ev', signed(ev[move], digits)));
  }
  // A disabled button that keeps focus can swallow the Space key.
  if (answer && document.activeElement?.disabled) document.activeElement.blur();
  if ((now === 'answer' || now === 'done') && [document.body, null].includes(document.activeElement)) $('next').focus({ preventScroll: true });
}

const NAMES = { ...MOVES, Y: 'Insurance', N: 'No insurance' };

function renderVerdict() {
  const { last } = table();
  const box = $('verdict');
  $('print').hidden = !!last;
  box.className = last ? (last.right ? 'right' : 'wrong') : '';
  if (!last) { box.replaceChildren(); return; }
  const cost = last.ev[last.best] - last.ev[last.move];
  let text = last.key === 'insurance' ? '' : `${labelOf(last.key)}. `;
  if (!last.right) text += `You chose ${NAMES[last.move].toLowerCase()}, which costs ${cost < 0.005 ? 'less than 0.01' : cost.toFixed(2)} units more on average.`;
  if (!last.counted) text += ` Not counted${last.peeked ? `, ${last.peeked}` : ''}.`;
  const title = el('strong', '', last.right ? 'Correct: ' : 'Right answer: ');
  title.append(el('span', 'answer', NAMES[last.best]));
  const next = [title, el('p', '', text.trim())];
  if (box.textContent !== next.map((n) => n.textContent).join('')) box.replaceChildren(...next);
}

let chartRule; // the rule the chart was last drawn for
function renderChart() {
  const box = $('chart-table');
  if (!settings.chart) return;
  if (chartRule !== settings.h17) {
    chartRule = settings.h17;
    box.replaceChildren(...chart(settings.h17).map(({ title, rows }) => {
      const table = el('table');
      const head = el('tr');
      head.append(el('th', '', ''), ...DEALER.map((up) => el('th', '', upName(up))));
      table.append(el('caption', '', title), head, ...rows.map(({ name, cells }) => {
        const tr = el('tr');
        tr.append(el('th', '', name), ...cells.map(({ key, move, other }) => {
          const td = el('td', move, move + other.toLowerCase());
          td.dataset.spot = key;
          td.title = `${name} vs ${upName(+key.split('-')[1])}: ${MOVES[move]}${other ? `, or ${MOVES[other].toLowerCase()} if you can't` : ''}`;
          return td;
        }));
        return tr;
      }));
      return table;
    }));
  }
  const { last } = table();
  // Point out the hand you just answered, never the one you're deciding.
  const spot = last && last.key !== 'insurance' ? chartKey(last.key) : '';
  $('chart-insurance').classList.toggle('here', last?.key === 'insurance');
  for (const td of box.querySelectorAll('td')) td.classList.toggle('here', td.dataset.spot === spot);
}

function renderTally() {
  const { bank, hands, right } = settings.scores[settings.mode];
  $('tally').textContent = `${units(bank)} unit${Math.abs(bank) === 1 ? '' : 's'} · ${right} of ${hands} right`;
}

function renderWeak() {
  const list = weakSpots(store.stats);
  // Don't show the answer to the hand being decided.
  const current = phase() === 'insurance' ? 'insurance' : currentSpot()?.key;
  $('weak-count').textContent = list.length || '';
  $('weak').replaceChildren(...list.map(([key, e]) => {
    const row = el('div', 'weak');
    const [label, best] = key === 'insurance' ? ['Insurance', 'No insurance'] : [labelOf(key), MOVES[bestFor(key, settings.h17)]];
    const answer = el('p', '', key === current ? 'On the table now' : 'Right answer: ');
    if (key !== current) answer.append(el('b', '', best));
    row.append(el('b', '', label), answer,
      el('small', '', e.recent.endsWith('1') ? 'Right once. Once more clears it.' : 'Get it right twice in a row to clear it.'));
    return row;
  }));
  if (!list.length) $('weak').append(el('p', '', 'None right now. Miss a hand and it stays here until you get it right twice in a row.'));
  $('saved').textContent = store.synced ? 'Synced across your devices' : 'Saved in this browser';
}

const SWITCHES = ['hint', 'payouts', 'h17'];

function render() {
  const spot = currentSpot();
  const deciding = spot || phase() === 'insurance';
  if (deciding && settings.hint) table().peeked = 'the hint was on';
  else if (deciding && settings.chart) table().peeked = 'you had the chart open';
  $('mode-random').setAttribute('aria-pressed', !isDrill());
  $('mode-challenge').setAttribute('aria-pressed', isDrill());
  for (const id of SWITCHES) $(id).checked = settings[id];
  renderTally();
  renderTable();
  renderActions(spot);
  renderVerdict();
  renderChart();
  renderWeak();
  keepHands();
}

// ---- Controls ----

for (const mode of ['random', 'challenge']) {
  $(`mode-${mode}`).addEventListener('click', () => switchMode(mode));
}
for (const id of SWITCHES) {
  $(id).addEventListener('change', (e) => {
    settings[id] = e.target.checked;
    saveSettings(settings);
    render();
  });
}
for (const id of ['weak', 'chart', 'help', 'options']) {
  const box = $(`${id}-section`);
  box.open = settings[id];
  box.addEventListener('toggle', () => {
    if (settings[id] === box.open) return;
    settings[id] = box.open;
    saveSettings(settings);
    render();
  });
  // After a mouse click, let Space go back to dealing instead of toggling this.
  box.querySelector('summary').addEventListener('click', (e) => { if (e.detail) e.currentTarget.blur(); });
}
$('moves').addEventListener('click', (e) => {
  const move = e.target.closest('button')?.dataset.move;
  if (move) act(move);
});
$('insurance').addEventListener('click', (e) => {
  const move = e.target.closest('button')?.dataset.move;
  if (move) insure(move);
});
$('next').addEventListener('click', carryOn);

// Erasing takes a second tap within a few seconds.
function confirmTwice(id, erase) {
  const button = $(id);
  const label = button.textContent;
  let timer;
  const calm = () => { clearTimeout(timer); timer = null; button.textContent = label; };
  button.addEventListener('click', () => {
    if (timer) { calm(); erase(); return; }
    button.textContent = 'Tap again';
    timer = setTimeout(calm, 4000);
  });
}

// A fresh start in this mode: zero the numbers beside the button and redeal.
$('reset-stats').addEventListener('click', () => {
  settings.scores[settings.mode] = { bank: 0, hands: 0, right: 0 };
  tables[settings.mode] = newTable(settings.mode);
  saveSettings(settings);
  deal();
});
confirmTwice('reset-weak', () => store.reset());

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const key = e.key.toUpperCase();
  if (e.key === ' ' || e.key === 'Enter') {
    if (e.target.closest?.('button, input, summary')) return;
    e.preventDefault();
    carryOn();
  } else if (phase() === 'insurance' && (key === 'Y' || key === 'N')) insure(key);
  else if (key in MOVES) act(key);
});

restoreHands();
if (table().round) render();
else deal();
store.connect();
