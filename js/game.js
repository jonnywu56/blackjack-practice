// One round of blackjack, dealt from a freshly shuffled 6-deck shoe.
import { handOf, dealerStands } from './engine.js';

// A card is { rank: 1..13, suit: 0..3 }.
export const valueOf = (card) => Math.min(card.rank, 10);
export const scoreOf = (cards) => handOf(cards.map(valueOf));

const MAX_HANDS = 4;

export class Round {
  // cards: optional { player: [card, ...], up: card } to deal a set situation.
  constructor({ h17 = true, rng = Math.random, cards } = {}) {
    this.h17 = h17;
    this.rng = rng;
    this.shoe = [];
    for (let i = 0; i < 6 * 52; i++) this.shoe.push({ rank: (i % 13) + 1, suit: Math.floor(i / 13) % 4 });
    const player = cards ? cards.player.map((c) => this.take(c)) : [this.draw(), this.draw()];
    this.dealer = [cards ? this.take(cards.up) : this.draw(), this.draw()];
    this.hands = [this.newHand(player)];
    this.active = 0;
    this.insured = false;
    this.insuranceNet = 0;
    this.phase = 'insurance'; // insurance -> play -> done
    if (valueOf(this.dealer[0]) !== 1) this.peek();
  }

  // A plain copy to save, and the round it came from. Every draw is random, so
  // the rest of the shoe is just the cards not on the table.
  save() {
    const { h17, dealer, hands, active, insured, insuranceNet, phase } = this;
    return { h17, dealer, hands, active, insured, insuranceNet, phase };
  }

  static restore(saved) {
    const round = new Round();
    round.shoe.push(...round.dealer, ...round.hands[0].cards);
    Object.assign(round, structuredClone(saved));
    for (const card of [...round.dealer, ...round.hands.flatMap((h) => h.cards)]) round.take(card);
    return round;
  }

  newHand(cards, fromSplit = false) {
    return { cards, fromSplit, bet: 1, over: false, surrendered: false, result: '', net: 0 };
  }

  draw() {
    const i = Math.floor(this.rng() * this.shoe.length);
    const card = this.shoe[i];
    this.shoe[i] = this.shoe[this.shoe.length - 1];
    this.shoe.pop();
    return card;
  }

  take({ rank, suit }) {
    const i = this.shoe.findIndex((c) => c.rank === rank && c.suit === suit);
    return this.shoe.splice(i, 1)[0];
  }

  get up() { return valueOf(this.dealer[0]); }
  get hand() { return this.hands[this.active]; }
  get net() { return this.insuranceNet + this.hands.reduce((sum, h) => sum + h.net, 0); }

  insure(yes) {
    if (this.phase !== 'insurance') return;
    this.insured = yes;
    this.peek();
  }

  peek() {
    const dealerBJ = this.isBlackjack(this.dealer);
    if (this.insured) this.insuranceNet = dealerBJ ? 1 : -0.5;
    if (dealerBJ || this.isBlackjack(this.hands[0].cards)) this.finish();
    else this.phase = 'play';
  }

  isBlackjack(cards, fromSplit = false) {
    return !fromSplit && cards.length === 2 && scoreOf(cards).total === 21;
  }

  // Letters of the moves allowed on the active hand.
  legal() {
    if (this.phase !== 'play') return '';
    const { cards, fromSplit } = this.hand;
    let moves = 'HS';
    if (cards.length === 2) {
      moves += 'D';
      if (valueOf(cards[0]) === valueOf(cards[1]) && this.hands.length < MAX_HANDS) moves += 'P';
      if (!fromSplit) moves += 'R';
    }
    return moves;
  }

  act(move) {
    if (!this.legal().includes(move)) return;
    const hand = this.hand;
    if (move === 'S') hand.over = true;
    if (move === 'R') hand.over = hand.surrendered = true;
    if (move === 'H') hand.cards.push(this.draw());
    if (move === 'D') {
      hand.bet = 2;
      hand.cards.push(this.draw());
      hand.over = true;
    }
    if (move === 'P') {
      const aces = valueOf(hand.cards[0]) === 1;
      const pair = hand.cards.map((c) => this.newHand([c, this.draw()], true));
      if (aces) pair.forEach((h) => { h.over = true; });
      this.hands.splice(this.active, 1, ...pair);
    }
    this.advance();
  }

  advance() {
    for (const h of this.hands) if (scoreOf(h.cards).total >= 21) h.over = true;
    const next = this.hands.findIndex((h) => !h.over);
    if (next === -1) this.finish();
    else this.active = next;
  }

  finish() {
    this.phase = 'done';
    const dealerBJ = this.isBlackjack(this.dealer);
    const live = this.hands.some((h) => !h.surrendered && scoreOf(h.cards).total <= 21
      && !this.isBlackjack(h.cards, h.fromSplit));
    while (live && !dealerBJ && !dealerStands(scoreOf(this.dealer), this.h17)) this.dealer.push(this.draw());
    const dealer = scoreOf(this.dealer).total;

    for (const h of this.hands) {
      const { total } = scoreOf(h.cards);
      const bj = this.isBlackjack(h.cards, h.fromSplit);
      if (h.surrendered) [h.result, h.net] = ['Surrendered', -0.5];
      else if (total > 21) [h.result, h.net] = ['Bust', -h.bet];
      else if (bj && dealerBJ) [h.result, h.net] = ['Push', 0];
      else if (bj) [h.result, h.net] = ['Blackjack', 1.5];
      else if (dealerBJ) [h.result, h.net] = ['Dealer blackjack', -h.bet];
      else if (dealer > 21 || total > dealer) [h.result, h.net] = ['Win', h.bet];
      else if (total === dealer) [h.result, h.net] = ['Push', 0];
      else [h.result, h.net] = ['Lose', -h.bet];
    }
  }
}
