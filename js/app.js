import { MOVES, INSURANCE_EV } from './engine.js';
import { Round, scoreOf, valueOf } from './game.js';
import { spotFor, bestFor, labelOf, dealSpot, nextSpot, readSpot, weakSpots, Tally, chart, chartKey, DEALER, upName } from './trainer.js';
import { Store, loadSettings, saveSettings, loadHand, saveHand } from './store.js';

const $ = (id) => document.getElementById(id);
const settings = loadSettings({
  mode: 'random', hint: false, chart: false, payouts: true, h17: true, bank: 0, bestStreak: 0, version: 1,
});
if (settings.version < 2) { // payouts used to be off unless turned on
  settings.payouts = true;
  settings.version = 2;
}
const store = new Store(() => renderWeak());

let round;          // random mode: the Round being played
let drill;          // challenge mode: { player, up, legal, h17, answered }
let last = null;    // the decision just graded: { key, move, best, ev, right, counted }
const lasts = { random: null, challenge: null }; // the same, for the mode you left
let pause = null;   // while the answer is showing: { timer, move, resume }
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

// How long the answer shows before a Random hand carries on.
const PAUSE = { right: 900, wrong: 2200 };

function deal() {
  last = null;
  tallies[settings.mode].start();
  if (isDrill()) {
    const key = nextSpot(store.stats, recentKeys);
    recentKeys = [...recentKeys, key].slice(-6);
    const { late, kind } = readSpot(key);
    drill = { ...dealSpot(key), legal: late ? 'HS' : `HSDR${kind === 'p' ? 'P' : ''}`, h17: settings.h17, answered: false };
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

const phase = () => (pause ? 'pause' : isDrill() ? (drill.answered ? 'done' : 'play') : round.phase);
const legal = () => (phase() !== 'play' ? '' : isDrill() ? drill.legal : round.legal());

// The soft 17 rule for the hand in play. Changing it applies from the next one.
const rule = () => (isDrill() ? drill : round).h17;

function currentSpot() {
  if (phase() !== 'play') return null;
  return isDrill()
    ? spotFor(drill.player, valueOf(drill.up), drill.legal, rule())
    : spotFor(round.hand.cards, round.up, round.legal(), rule());
}

function grade(key, move, { ev, best }) {
  const right = move === best;
  last = { key, move, ev, best, right, counted: !settings.hint && !settings.chart };
  tallies[settings.mode].decide(right, !last.counted);
  if (!last.counted) return;
  if (isDrill()) {
    streak = right ? streak + 1 : 0;
    settings.bestStreak = Math.max(settings.bestStreak, streak);
    saveSettings(settings);
  }
  store.answer(key, right);
}

// Show the answer for a moment, then play the move.
function playAfterPause(move) {
  const resume = () => {
    clearTimeout(pause.timer);
    pause = null;
    playMove(move);
    render();
  };
  pause = { move, resume, timer: setTimeout(resume, last.right ? PAUSE.right : PAUSE.wrong) };
}

function playMove(move) {
  if (move === 'Y' || move === 'N') round.insure(move === 'Y');
  else round.act(move);
  if (round.phase === 'done') bankRound();
}

function act(move) {
  if (!legal().includes(move)) return;
  const spot = currentSpot();
  grade(spot.key, move, spot);
  if (isDrill()) {
    drill.answered = true;
    tallies.challenge.finish();
  } else playAfterPause(move);
  render();
}

// Insurance costs half the bet, so its value is halved to match the others.
const INSURANCE = { ev: { Y: INSURANCE_EV / 2, N: 0 }, best: 'N' };

function insure(move) {
  if (phase() !== 'insurance') return;
  grade('insurance', move, INSURANCE);
  playAfterPause(move);
  render();
}

// Each mode keeps its own hand, so switching can't be used to get a new one.
function switchMode(mode) {
  if (settings.mode === mode) return;
  pause?.resume();
  lasts[settings.mode] = last;
  settings.mode = mode;
  saveSettings(settings);
  last = lasts[mode];
  if (isDrill() ? drill : round) render();
  else deal();
}

function keepHand() {
  if (!round) return;
  const { decisions, missed, hinted } = tallies.random;
  saveHand({
    round: round.save(), last: isDrill() ? lasts.random : last, move: pause?.move, tally: { decisions, missed, hinted },
  });
}

function restoreHand() {
  try {
    const saved = loadHand();
    if (!saved) return;
    round = Round.restore(saved.round);
    lasts.random = saved.last;
    Object.assign(tallies.random, saved.tally);
    if (saved.move) playMove(saved.move); // closed while the answer was showing
  } catch { round = undefined; lasts.random = null; }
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
  $('rule').textContent = `Dealer ${rule() ? 'hits' : 'stands on'} soft 17. Insurance pays 2 to 1.`;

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

// The answered decision stays on the buttons through the pause, and until the
// next hand if it ended this one.
function renderActions(spot) {
  const now = phase();
  const answer = now === 'pause' || now === 'done' ? last : null;
  const insuring = now === 'insurance' || answer?.key === 'insurance';
  $('moves').hidden = insuring;
  $('insurance').hidden = !insuring;
  $('next').classList.toggle('waiting', now !== 'done');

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
  if (now === 'done' && [document.body, null].includes(document.activeElement)) $('next').focus({ preventScroll: true });
}

const NAMES = { ...MOVES, Y: 'Insurance', N: 'No insurance' };

function renderVerdict() {
  const box = $('verdict');
  $('print').hidden = !!last;
  box.className = last ? (last.right ? 'right' : 'wrong') : '';
  if (!last) { box.replaceChildren(); return; }
  const cost = last.ev[last.best] - last.ev[last.move];
  let text = last.key === 'insurance' ? '' : `${labelOf(last.key)}. `;
  if (!last.right) text += `${NAMES[last.move]} costs ${cost < 0.005 ? 'less than 0.01' : cost.toFixed(2)} units more on average.`;
  if (!last.counted) text += ` Not counted, ${settings.hint ? 'the hint was on' : 'the chart was open'}.`;
  const title = last.right ? `Right: ${NAMES[last.move]}` : `Miss: ${NAMES[last.best]} was best`;
  const next = [el('strong', '', title), el('p', '', text.trim())];
  if (box.textContent !== next.map((n) => n.textContent).join('')) box.replaceChildren(...next);
}

let chartRule; // the rule the chart was last drawn for
function renderChart() {
  const box = $('chart-table');
  $('chart-section').hidden = !settings.chart;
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
  // Point out the hand you just answered, never the one you're deciding.
  const spot = last && last.key !== 'insurance' ? chartKey(last.key) : '';
  for (const td of box.querySelectorAll('td')) td.classList.toggle('here', td.dataset.spot === spot);
}

function renderTally() {
  const parts = isDrill()
    ? [`Streak ${streak}`, `Best ${settings.bestStreak}`]
    : [`${units(settings.bank)} unit${Math.abs(settings.bank) === 1 ? '' : 's'}`];
  const { hands, right } = tallies[settings.mode];
  if (hands) parts.push(`${right} of ${hands} right`);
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
  for (const id of ['hint', 'chart', 'payouts', 'h17']) $(id).checked = settings[id];
  renderTally();
  renderTable();
  renderActions(spot);
  renderVerdict();
  renderChart();
  keepHand();
}

// ---- Controls ----

for (const mode of ['random', 'challenge']) {
  $(`mode-${mode}`).addEventListener('click', () => switchMode(mode));
}
for (const id of ['hint', 'chart', 'payouts', 'h17']) {
  $(id).addEventListener('change', (e) => {
    settings[id] = e.target.checked;
    saveSettings(settings);
    if (id === 'h17') renderWeak();
    render();
  });
}
$('moves').addEventListener('click', (e) => {
  const move = e.target.closest('button')?.dataset.move;
  if (move) act(move);
});
$('insurance').addEventListener('click', (e) => {
  const move = e.target.closest('button')?.dataset.move;
  if (move) insure(move);
});
document.querySelector('.table').addEventListener('click', () => pause?.resume()); // skip the wait
$('next').addEventListener('click', deal);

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

// Clears the numbers beside the button: units and score, or streaks and score.
// The hand in play carries on.
confirmTwice('reset-stats', () => {
  Object.assign(tallies[settings.mode], { hands: 0, right: 0 });
  if (isDrill()) { streak = 0; settings.bestStreak = 0; } else settings.bank = 0;
  saveSettings(settings);
  renderTally();
});
confirmTwice('reset-weak', () => store.reset());

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const key = e.key.toUpperCase();
  if (e.key === ' ' || e.key === 'Enter') {
    if (e.target.closest?.('button, input')) return;
    e.preventDefault();
    if (pause) pause.resume();
    else if (phase() === 'done') deal();
  } else if (phase() === 'insurance' && (key === 'Y' || key === 'N')) insure(key);
  else if (key in MOVES) act(key);
});

renderWeak();
restoreHand();
if (round && !isDrill()) { last = lasts.random; render(); } else deal();
store.connect();
