# The application

One Node.js service (25 or later) with the built-in HTTP server and SQLite, and
one dependency, for passkeys.

- `/arena`: people against a machine team, reading the same positions. It is on
  as soon as there is a question bank (`ARENA_BANK_ROOT`), see
  [docs/arena-questions.md](../docs/arena-questions.md).
- `/practice`: open, untimed tile-efficiency practice (`PRACTICE_BANK_ROOT`,
  [docs/practice-bank-schema.md](../docs/practice-bank-schema.md)). An
  administrator can close it and open it again in the admin pages: while it is
  closed the page and its API answer `403`, and unfinished rounds stay as they
  are.
- `/exam`: an adaptive test, off until `EXAM_ENABLED=true`.
- `/admin`: the administrator's side. In production it answers only on the host
  names in `ADMIN_HOSTNAMES`.

## On this computer

```bash
npm ci
npm run demo      # http://localhost:3000, with the sample questions
npm run check
npm test
```

Outside production (`NODE_ENV` not set to `production`), a dev admin account is
available (`admin` / `DevOnly-ChangeMe!`). In production, the server requires
`SESSION_SECRET`, `ADMIN_USERNAME`, and `ADMIN_PASSWORD` to start. The account is
made once, with the first start on a new database; changing these variables later
does not change it.

## Settings

Every setting is an environment variable; `.env.example` lists the usual ones.
Docker Compose reads `.env`; without Compose, start the app with
`node --env-file=.env src/server.js`. Never put the real `.env` into an image, a
public directory or a repository.

## Migrations

They run when the server starts. `npm run migrate:status` lists them, and
`npm run migrate` runs them by hand. Once a migration has been applied, do not
edit it: its checksum is checked on every startup. Add a new migration file
instead.

## Scripts

| Script | What it does |
|---|---|
| `demo.mjs` | runs the site locally with the sample questions |
| `build-arena-bank.mjs` | builds `arena-bank.sqlite` from a JSONL question file |
| `arena-bank-check.mjs` | checks whether a new bank still covers the questions already answered in the database |
| `arena-review.mjs` | inspects arena stats and manages accounts from the command line |
| `arena-walk.mjs` | plays full rounds against a running test server; it uses questions up and leaves a player behind |
| `smoke-test.mjs` | checks public pages, headers, and endpoints that should stay closed |
| `backup-db.mjs`, `restore-check.mjs` | backs up the running database; checks that a backup is intact and holds the tables of this application |
| `generate-secrets.mjs` | generates secrets for `.env` |
| `guard-public-tree.mjs` | fails if git tracks a file that should stay private |

[deploy/README.md](../deploy/README.md) is about running it on a server.
