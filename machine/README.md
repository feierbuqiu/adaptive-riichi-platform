# The machine team's reading model

One member of the machine team, with its weights: a transformer with 20.8 million
parameters. It reads the discards and calls of a hand in order, as one player sees
them, and estimates the hands of the other three. It does not choose discards.

The machine team combines its estimates with those of other readers. Those are not
included.

## Try it

It needs Python 3.10 or later and PyTorch, and no graphics card.

```bash
pip install torch numpy
python machine/reader.py examples/arena-sample/questions.jsonl
```

This prints a line for every player that a question asks about: how likely the
player is to be tenpai, and the six tiles the player is most likely to win on. With
`--json` it prints every number instead. From another program in this folder:

```python
from reader import Reader

seen = Reader().read(question["q"])      # q as described in docs/arena-questions.md
seen[2]["tenpai"]                        # how likely seat 2 is to be tenpai
seen[2]["wins"]["4p"]                    # how likely seat 2 can win on the 4p
```

It is given `q`, the part of a question that the answering player sees, and nothing
else. For each of the other three seats it returns these chances, from 0 to 1:

| Key | The chance that |
|---|---|
| `tenpai` | the hand is tenpai |
| `wins` | the player can win on the tile if it is discarded now: it is among the waits, the hand has a yaku, and the player is not in furiten |
| `waits` | the tile is among the waits, whether or not the player can win on it |
| `holds` | the concealed hand has at least one, two, and three of the tile |
| `far` | the hand is 0, 1, 2, 3, 4, 5, 6, and 7 or more steps from tenpai |

`wins`, `waits`, and `holds` have an entry for each of the 34 kinds of tile, `1m` to
`7z`. A red five counts as a five.

## Using it for a question bank

These are the model's own estimates, not ready-made chances for a question:

- A question about winning tiles is only asked when the player is tenpai. Given
  that, the chance of a tile is `wins` divided by `tenpai`.
- The model does not work out the rules. Now and then it gives a chance to a tile
  that no hand can win on. Set those to 0; `tools/able.mjs` finds them.
- Compare the chances with what happened in positions of your own: of the answers
  given 60%, about 60% should turn out right. If not, adjust them.

## Training

It was trained on human games from Mahjong Soul. In every training step the three
suits of a hand were interchanged at random. The hidden tiles were what it had to
estimate, never part of what it was given.

## Test

`python machine/test_reader.py` checks that the weights are the released ones and
that the sample questions give the numbers in `expected.json`. Those were computed
with a second implementation of the network.

| File | Size | SHA-256 |
|---|---|---|
| `reader.safetensors` | 83233560 bytes | `ca35d5e9d9966098b6ca5d7f6c1d802d3b2b06c5c4591f15e93d0632c888c776` |

The file holds numbers only; loading it runs no code.

## License

The weights are under the [Model Weights License](LICENSE-WEIGHTS), not under the MIT
License of the code. It allows any use, including commercial use, except the analysis
of matches that are still being played. The host of a match may analyse it live, for
example for a broadcast, as long as the results do not reach the players before the
match has ended.
