# Arena question bank format

The arena is on as soon as the server finds a question bank. A bank is made from
a folder with two files, a configuration file and a JSON Lines question source.

## `bank.config.json`

```json
{
  "label": "示例题",
  "rooms": { "j": "J 桌", "t": "T 桌", "p": "P 桌" },
  "questions": "questions.jsonl"
}
```

- `label` is optional. The pages write it next to every question, on the table, in
  the explanation, and in the results. Here it says "sample question".
- `rooms` groups the questions. The pages call a group a table. A code is letters
  and digits, at most 8; the name is free.
- `questions` must be a filename in the same directory.

## Building and mounting

```bash
cd app
node scripts/build-arena-bank.mjs ../examples/arena-sample data/bank
HOST=127.0.0.1 PRACTICE_BANK_ROOT=../examples/practice-bank ARENA_BANK_ROOT=data/bank node src/server.js
```

The first path is the folder with `bank.config.json`, the second the one to write
to. The server does not start without a practice bank; the example will do. Without
`HOST` it listens on every network interface.

Every question is checked first: its fields, its options, a chance for every
option, and no more than four of any tile. If one question fails, nothing is
written and the line is named. The resulting `arena-bank.sqlite` holds the
answers. It must stay in private storage, outside every public directory, and be
mounted read-only.

`examples/arena-sample/` is a complete example with all twelve kinds of question.

## Question JSONL

Each line contains one object, `{ "id": …, "q": …, "a": …, "k": … }`. `id` has
up to 40 letters, digits, `-` or `_`; players never see it, administrators do.

Everything in `q` and `a` is sent to the players, so the build refuses fields that
are not described here. Never change a question that has been played: give the new
version a new `id` and keep the old one in the bank, or old rounds can no longer be
looked at.

Tile values use MPSZ notation: `1z` to `7z` are east, south, west, north, white,
green, red, and `0m`, `0p`, `0s` are the red fives. Seats are 0 to 3 in turn
order; `oya` is the dealer.

### `q`: what the answering player sees

| Field | Meaning |
|---|---|
| `mode`, `sit`, `room` | the kind of question (table below); whether the player asked about is in `riichi` or has an `open` hand; the group |
| `wind`, `kyoku`, `honba`, `sticks`, `oya`, `scores` | round wind (0 east, 1 south), hand number, counters, deposits, dealer, four scores, all as they were when the hand began: the page takes off the deposit for a riichi by itself |
| `dora` | the dora indicator |
| `me`, `hand` | the seat of the answering player and the 13 tiles dealt to it |
| `ev` | everything that happened, step by step |
| `target` | the seats asked about: one; two for `who`; `[]` for `wall` |
| `options`, `tile` | the options, always strings: for `who` the two seats of `target` as `"0"` to `"3"`, for payments the amounts; for payments, the tile the hand is won on |

Steps in `ev`:

| Step | Meaning |
|---|---|
| `["t", 2]`, `["t", 0, "3p"]` | a draw; the tile only for the answering player |
| `["d", 2, "9s", 0]` | a discard; 0 from the hand, 1 the tile just drawn |
| `["r", 2]`, `["a", 2]` | riichi declared (the next discard is the declaration tile), riichi accepted |
| `["c", 3, "4m", ["2m", "3m"], 2]` | seat 3 calls chi on the 4m of seat 2 with these two tiles |
| `["p", 3, "7z", ["7z", "7z"], 0]` | pon, written the same way |

The last step is the draw of the answering player, before the discard. Positions
after a kan cannot be shown.

### `a`: shown after the answer

| Field | Meaning |
|---|---|
| `hands` | the concealed tiles of the seats asked about; of all three opponents for `wall` |
| `waits`, `ron`, `far` | what the hand waits for; what it could win on right now and somebody could still discard; its shanten number, 0 for tenpai |
| `right` | the right answer, or a list where several can be right |
| `machine` | the opponent's answer |
| `win` | for yaku and payments: `[tile, [yaku, …], han, fu, points]` for every winning tile |

`hands`, `waits`, `ron`, and `far` are objects keyed by seat.

### `k`: how sure the opponent is

The server keeps this to itself; the pages show the chances after the answer.

| Field | Meaning |
|---|---|
| `p` | the chance of every option, 0 to 1, in the order of the options. 0 means impossible; an option that is merely unlikely must not be 0 |
| `low` | optional: what somebody who only knows the basics gets on average. It sets the par of the question; without it, blind picking is taken |
| `by` | optional: which generation of the machine team answered. Older ones are marked as such on the page |

`machine` must be the option with the best chance; for `multi`, the tiles with the
best score on average, which the build only compares with single tiles. The points
follow these chances, so calibrate them: of the answers a bank gives 60%, 60%
should turn out right. [`machine/`](../machine/README.md) has a reading model that
estimates which tiles a player can win on, how likely the player is to be tenpai, and
which tiles the hand holds.

A bank can also carry the evidence behind its chances, clue by clue. The build
script does not cover that; see `openBank` and `whyFor` in `app/src/arena.js`.

## Kinds of question

| `mode` | Asked | On the page | `sit` | `options` | `right` | `p` |
|---|---|---|---|---|---|---|
| `four` | which of four tiles deals in | 读铳牌 · 四选一 | both | four tiles, exactly one wins | a tile | 4, sum 1 |
| `single` | a tile that deals in | 读铳牌 · 单项填空 | both | none | list, any one counts | 34, `1m` to `7z`, each on its own |
| `multi` | the tiles that deal in | 读铳牌 · 一点读 | both | none | list | `[[tiles, chance], …]`, one entry per possible wait, sum 1 |
| `ready` | how far from tenpai | 读听牌 · 差几步 | `open` | `["0", "1", "2", "3"]` | `"3"` means three or more | 4, sum 1 |
| `who` | which of two is tenpai | 读听牌 · 谁听牌 | `open` | the two seats, `"0"` to `"3"` | a seat, as a string | 2, sum 1 |
| `yaku` | a yaku of the hand | 读手役 · 单项填空 | `open` | yaku codes, `none` last | list, any one counts | one per option, each on its own |
| `flush` | is it really a flush | 读手役 · 真假染手 | `open` | `["no", "yes"]` | one of them | 2, sum 1 |
| `held` | which of four tiles is held | 读手牌 · 四选一 | both | four tiles, exactly one held | a tile | 4, sum 1 |
| `heldfill` | a tile that is held | 读手牌 · 单项填空 | `open` | none | list, any one counts | 34, each on its own |
| `wall` | which tile the wall has most of | 读山存量 | both | four tiles with equally many unseen | a tile | 4, sum 1 |
| `value` | what the hand pays | 读打点 · 四选一 | `open` | four amounts, as strings | an amount | 4, sum 1 |
| `valuefill` | what the hand pays | 读打点 · 单项填空 | `open` | none | an amount | one per entry of `PRICES` in `arena-core.js`, sum 1 |

The yaku codes are `YAKU` in `tools/able.mjs`.

A round of ten sets up to 20 questions aside, because every pass deals another
one; those not used go back when the round ends. Nobody meets the same question
twice, so a small bank runs out after a round or two per player.

## Checking a bank against the rules of the game

```bash
node tools/check.mjs examples/arena-sample/questions.jsonl
```

It enumerates the concealed hands consistent with the visible tiles and checks
that every option given a non-zero probability is possible, that the
probabilities for a question are mutually consistent, and that the yaku shown
after the answer are right. Winning tiles, yaku, and payments get all of this. For
the other kinds it only looks whether a tile can still be there, so passing does
not prove that every answer is right.

| Program | What it works out |
|---|---|
| `able.mjs` | which tiles a hand can win on, which yaku it can have, what it can pay |
| `worlds.mjs` | all tenpai hands that fit, by result, with the number of ways to draw each |
| `hull.mjs` | whether a set of chances can be mixed from those results |
| `yaku.mjs` | the yaku of an open hand, written independently of `able.mjs` |

## After changing the bank

Some sentences on the pages speak of the sample questions: the arena card in
`app/public/portal.html`; in `app/public/arena.html` the second line of the
lobby, the note below the tables, and the first points of the last section of
the rules. The data notice at the bottom of `portal.html` should describe your
own practice.
