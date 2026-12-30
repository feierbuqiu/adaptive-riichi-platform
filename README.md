# Adaptive Riichi Platform

A Node.js web app for riichi mahjong, covering a reading arena against a machine
team, untimed tile-efficiency practice, an adaptive exam, rankings, and an admin
backend.

| Module | What it is |
|---|---|
| Reading arena, `/arena` | People and a machine team read the same positions and answer separately. Twelve kinds of question: which tiles deal in, who is tenpai, which yaku a hand has, which tiles it holds, what is left in the wall, and what the hand pays. Every answer is scored at once, with an explanation of the points. |
| Reading model, `machine/` | One member of the machine team, with its weights. It reads a position as one player sees it and estimates the hands of the other three. |
| Practice, `/practice` | Open, untimed tile-efficiency practice: which tile to discard. |
| Examination, `/exam` | An adaptive tile-efficiency test. Off by default. |
| Administration, `/admin` | Live rounds, players, questions, and site settings. |

The pages are in Chinese.

## Scope

This repository has the web application, a reading model of the machine team with
its weights, tools, and deployment templates. The other members of the team are not
included. Nor are any private question banks, answer keys, question images, user
data, exports, databases, backups, or secrets.

When running your own instance, you supply your own question banks and config at
runtime via environment variables and read-only mounts, using the formats
documented in `docs/`.

## Try it

Requires Node.js 25 or later.

```bash
git clone https://github.com/feierbuqiu/adaptive-riichi-platform.git
cd adaptive-riichi-platform/app
npm ci
npm run demo
```

Open http://localhost:3000. Only this computer can reach the site, and
everything it writes is in `app/data/demo`. Stop the server and delete that folder to
start over. The clone downloads about 80 MB, nearly all of it the weights of the
reading model.

The demo runs on 24 sample questions, enough to try a round of ten or twenty. They
come from 30 games that AI players played among themselves, not from a private
question bank. The opponent in them exists for demonstration only and says
nothing about the strength of the machine team: it treats every hidden hand that
fits what can be seen as equally likely and counts them.

To see what the reading model makes of the same questions, go back to the root of the
repository. This needs Python 3.10 or later, and no graphics card:

```bash
pip install torch numpy
python machine/reader.py examples/arena-sample/questions.jsonl
```

[`machine/README.md`](machine/README.md) describes the numbers and how to use the
model for a question bank of your own.

## Architecture

- Single Node.js service with SQLite storage
- Plain HTML, CSS, and JavaScript on the front end
- Caddy reverse proxy and Docker Compose templates for deployment
- Server-side scoring, access control, rate limiting, and anti-abuse checks

In the arena the server owns everything: the browser gets one question at a time,
and the answer to it only afterwards. The machine team's answers are sealed with a
salted hash when a round starts, and the page checks the seal when the round ends.

## Repository layout

```text
.github/workflows/      Continuous integration (checks, migration check, tests, tree guard)
app/                    Application source, browser clients, scripts, and tests
app/migrations/         Ordered, immutable SQL schema migrations
assets/mahjong-tiles/   Public Mahjong SVG assets and a preview page
deploy/                 Public Caddy and Docker Compose templates
docs/                   Question bank formats
examples/               Safe example runtime data
machine/                The reading model: weights, program, and license
tools/                  Which hands, waits, yaku, and payments the visible tiles allow
```

## Local checks

```bash
cd app
npm run check
npm run migrate:check
npm test
node ../tools/check.mjs ../examples/arena-sample/questions.jsonl
python ../machine/test_reader.py    # needs PyTorch
```

Migrations are applied automatically on startup and can be inspected or applied
explicitly with `npm run migrate:status` and `npm run migrate`. A database made
by the version of June 2026 cannot be upgraded, because the first migrations have
changed since: startup stops with `checksum drift`. Begin with a new database.

To run your own site, copy `app/.env.example` to `app/.env`, provide a private
practice bank ([format](docs/practice-bank-schema.md)), an arena bank
([format](docs/arena-questions.md)), and any optional examination assets, then
use `deploy/docker-compose.example.yml` as the deployment starting point.
[`deploy/README.md`](deploy/README.md) describes the steps.

## Keeping private data out of git

The root `.gitignore` uses an allowlist so local files (question banks, SQLite
databases, `.env`, backups, and anything else outside the public tree) stay
untracked by default. `app/scripts/guard-public-tree.mjs` checks the tracked paths
again in CI. Neither looks inside files, so read what you stage.

## Signed commits

Commits and tags on `main` are signed with SSH and should show as **Verified**
on GitHub.

## Use of AI

This project was built largely by AI: models from Anthropic, OpenAI, and Google,
used side by side. The author coordinated the work and reviewed it.

## License

Three licenses apply, to different files:

- the code, the documentation, the clue table, and the sample
  questions: MIT License (`LICENSE`);
- the weights of the reading model, `machine/reader.safetensors`: Model Weights
  License (`machine/LICENSE-WEIGHTS`). It allows any use, including commercial use,
  except the analysis of matches that are still being played;
- the Mahjong tile images in `assets/mahjong-tiles/tiles/`: GNU General Public
  License v3.0 (`assets/mahjong-tiles/LICENSE`). They come from
  [WarL0ckNet/tile-art](https://github.com/WarL0ckNet/tile-art), based on icons by
  [Martin Persson](https://martinpersson.org). `assets/mahjong-tiles/NOTICE.md`
  lists the origin and every change.
