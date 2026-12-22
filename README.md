# Blackjack practice

A web page for practising blackjack basic strategy.

- **Random** plays full hands from a freshly shuffled 6-deck shoe and checks every decision.
- **Challenge** drills rare and commonly missed hands, one decision each; the hand is then finished with the best plays, so it wins or loses units like any other. Hands you have recently missed come up more often.
- **Show optimal strategy** marks the best move before you act. Those hands don't count towards your stats.
- **Show strategy chart** lists the best move for every hand, drawn from the same calculations. Hands played with it open don't count either.
- **Show payouts** puts each move's average result on its button once you choose. On by default.
- After each choice the best move turns green, and yours turns red if it was wrong. That stays up until you press Continue or Next hand (or Space).
- **Reset stats** zeroes the numbers beside it for the current mode and deals a new hand. **Reset weak spots** clears only the saved misses.
- Each mode keeps its hand when you switch, and hands and scores survive a reload.
- **Weak spots** lists hands you missed at least twice in your last 5 tries at them. Hands with one miss in those tries are listed under **Missed once lately**.
- The score counts whole hands: a hand is right only if every decision in it was.

## Rules

6 decks, blackjack pays 3 to 2, dealer hits soft 17 (can be switched off), double any two cards, double after split, split to 4 hands, split aces get one card each, late surrender, insurance pays 2 to 1.

## Run it

There is nothing to install or build. The page needs a local server because it uses JavaScript modules:

```bash
npm start
```

Then open http://localhost:8021. `npm test` runs the tests (Node only, no packages).

## How it works

| File | Job |
|---|---|
| `js/engine.js` | Works out the average result of every move, and so the best one |
| `js/game.js` | Deals and settles a round |
| `js/trainer.js` | Names and grades each decision, picks Challenge hands |
| `js/store.js` | Saves stats |
| `js/app.js` | Draws the page |

The best move comes from the calculated payouts, not a typed-in chart. The tests check it against a published chart for both soft 17 rules. Payouts assume a fresh shoe and that the dealer has already checked for blackjack.

## Hosting

The page is published as a private Claude artifact, where stats sync between devices through its database. All of that is in `js/store.js`. On any other static host, such as GitHub Pages, the same files work unchanged and stats stay in each browser.
