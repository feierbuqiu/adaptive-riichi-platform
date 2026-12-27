# Practice bank format

A practice bank is a local directory supplied at runtime, containing a
`bank.config.json` file and a JSON Lines question file.

## `bank.config.json`

```json
{
  "id": "example-practice",
  "displayName": "Example Practice Bank",
  "sourceFile": "questions.enriched.jsonl",
  "expectedUsableQuestions": 3,
  "cohortPool": [1, 2]
}
```

- `id` is a stable ASCII identifier.
- `displayName` is user-facing.
- `sourceFile` must be a filename in the same directory.
- `expectedUsableQuestions` prevents accidental partial imports.
- `cohortPool` contains unique question numbers shown first, in shuffled order,
  during the first round.

## Question JSONL

Each line contains one object:

```json
{
  "id": 1,
  "annotation": {
    "scene": { "round_wind": "东", "round_number": 1, "seat_wind": "南", "turn": 6 },
    "dora_indicators": "1z",
    "hand": "4789m2555p34567s",
    "draw": "5m",
    "melds": []
  },
  "answer": {
    "answer_action": "discard",
    "answer_tile": "2p",
    "public_practice_eligible": true,
    "is_disputed": false
  }
}
```

- `id` is a positive whole number, used once.
- `scene` is shown above the hand as it is written here.
- `answer_action` is `discard`, `riichi` (discard `answer_tile` and declare), or
  `kan` (a concealed kan of `answer_tile`).
- Only questions with `public_practice_eligible` true and `is_disputed` false are
  asked; `expectedUsableQuestions` counts those.

Tile values use MPSZ notation. Keep the bank directory outside any public web
root and point `PRACTICE_BANK_ROOT` to it (mounted read-only in production).
