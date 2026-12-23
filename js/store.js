// Saves practice stats. This is the only file that knows where they live:
// this browser always, and the Claude page's private database when there is
// one, which is what syncs devices. On any other host it is localStorage only.
import { record, isSpot } from './trainer.js';

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const write = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage is off */ }
};

export const loadSettings = (defaults) => ({ ...defaults, ...read('blackjack.settings', {}) });
export const saveSettings = (settings) => write('blackjack.settings', settings);

// The Random hand in play, so a reload can't be used to get a new one.
export const loadHand = () => read('blackjack.hand', null);
export const saveHand = (hand) => write('blackjack.hand', hand);

// Newest copy of each spot wins; anything from before the last reset, or that
// isn't a spot, is dropped.
export function merge(a, b, resetAt = 0) {
  const out = {};
  for (const [key, entry] of [...Object.entries(a), ...Object.entries(b)]) {
    if (isSpot(key) && entry?.t > resetAt && !(out[key]?.t >= entry.t)) out[key] = entry;
  }
  return out;
}

export class Store {
  constructor(onChange) {
    this.onChange = onChange;
    const { stats = {}, resetAt = 0 } = read('blackjack.stats', {});
    this.resetAt = resetAt;
    this.stats = merge(stats, {}, resetAt);
    this.synced = false;
    this.remote = null;   // database collection, once connected
    this.before = this.stats; // stats as loaded, until the first sync
    this.early = [];      // answers given before the first sync
    this.saving = new Map();
  }

  answer(key, right) {
    const t = Date.now();
    this.stats = { ...this.stats, [key]: record(this.stats[key], right, t) };
    if (this.synced) this.push(key);
    else this.early.push([key, right, t]);
    this.changed();
  }

  reset() {
    this.resetAt = Date.now();
    this.stats = {};
    this.before = {};
    this.early = [];
    if (this.synced) this.push('reset');
    this.changed();
  }

  changed() {
    write('blackjack.stats', { stats: this.stats, resetAt: this.resetAt });
    this.onChange();
  }

  // One write at a time per spot; a newer answer waits, then saves the latest.
  async push(key) {
    if (this.saving.has(key)) { this.saving.set(key, true); return; }
    this.saving.set(key, false);
    try {
      const body = key === 'reset' ? { t: this.resetAt } : this.stats[key];
      if (body) await this.remote.doc(key).set(body);
    } catch {
      this.disconnected(); // still saved in this browser
    }
    const again = this.saving.get(key);
    this.saving.delete(key);
    if (again && this.synced) this.push(key);
  }

  disconnected() {
    if (this.synced) this.before = this.stats;
    this.synced = false;
    this.onChange();
  }

  async connect() {
    try {
      const claude = globalThis.claude;
      if (!claude?.use) return;
      const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
      const id = await user?.id();
      if (!db || !id) return;
      this.remote = db.collection(`data/users/${id}`);
      this.remote.onSnapshot(
        (snap) => { if (!snap.metadata.fromCache) this.receive(snap.docs); },
        () => this.disconnected(),
      );
    } catch { /* no database here: stay local */ }
  }

  receive(docs) {
    const remote = {};
    let resetAt = 0;
    for (const doc of docs) {
      if (doc.id === 'reset') resetAt = doc.data().t;
      else remote[doc.id] = doc.data();
    }
    const localReset = this.resetAt > resetAt;
    this.resetAt = Math.max(this.resetAt, resetAt);
    const first = !this.synced;
    this.stats = merge(remote, first ? this.before : this.stats, this.resetAt);
    if (first) {
      this.synced = true;
      // Replay early answers on top of what other devices saved.
      for (const [key, right, t] of this.early) {
        if (t > this.resetAt) this.stats[key] = record(this.stats[key], right, t);
      }
      this.early = [];
      if (localReset) this.push('reset');
      for (const key in this.stats) if (this.stats[key].t !== remote[key]?.t) this.push(key);
    }
    this.changed();
  }
}
