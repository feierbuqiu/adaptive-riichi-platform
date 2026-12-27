# Running it on a server

One small Linux server is enough: Docker Compose, Caddy for HTTPS, and SQLite on
the local disk. There is no separate database, queue or CDN to set up.

## Files on the server

Copy the whole repository, not only `app/`: the containers mount files from the
root as well. Everything private goes into `private-data/`, which git ignores:

```text
private-data/app/                        the SQLite database (app.sqlite), written by the app
private-data/practice-bank/              bank.config.json and the JSONL file it names
private-data/arena-bank/                 arena-bank.sqlite, made from your own questions
```

Neither bank may ever live under a public web root: both hold the answers. The
arena stays switched off as long as there is no `arena-bank.sqlite`.
`docs/arena-questions.md` says how to make one. The app does not start without a
practice bank. For a first try the examples will do for both:

```bash
cd app && npm ci --omit=dev
node scripts/build-arena-bank.mjs ../examples/arena-sample ../private-data/arena-bank
cp -r ../examples/practice-bank ../private-data/
mkdir -p ../private-data/app
```

## First start

In the root of the repository:

```bash
node app/scripts/generate-secrets.mjs admin
cp app/.env.example app/.env
sudo chown -R 1000:1000 private-data/app
```

The app runs as user 1000 inside its container and has to write to that folder.

Paste the generated secrets into `app/.env`, enter your host names, replace
`ADMIN_PASSWORD` with a long unique password, and add the generated TOTP secret
to an authenticator app. Set `ADMIN_PASSWORD_LOGIN=true` for the first
administrator login. Once you have registered a passkey and saved the recovery
codes, set it back to `false` and recreate the app container. Passkeys require
user verification (device PIN or biometric); administrator sessions end after
one day at most, or after an hour without a request.

Put your host names into `Caddyfile.example` too, then check and start:

```bash
docker compose -f deploy/docker-compose.example.yml config --quiet
docker compose -f deploy/docker-compose.example.yml up -d --build
docker compose -f deploy/docker-compose.example.yml logs -f
```

`EXAM_ENABLED=false` keeps the exam shut: `/exam` and its API answer `403`.

## DNS and ports

```text
example.com        A  <address of the server>
admin.example.com  A  <address of the server>
```

Open ports 80 and 443 to everybody, port 22 only to yourself, and never the
app's own port 3000. Behind a CDN, open 80 and 443 only to the address ranges
the CDN publishes, so that nobody can go around it.

## The visitor's address

Rate limits, daily quotas, and multi-account checks rely on the visitor's IP
address. The app reads it from `CF-Connecting-IP`, `X-Real-IP`, and
`X-Forwarded-For`, in that order, and trusts them. Since any client can spoof
these headers, the reverse proxy in front of the app has to overwrite them;
otherwise a visitor can fake a new IP on every request and bypass the limits.

- **Directly on the internet:** `Caddyfile.example` does it. It drops
  `CF-Connecting-IP` and sets `X-Real-IP` to the address Caddy itself sees.
- **Behind a CDN:** every connection comes from the CDN, so all visitors would
  share a few addresses and run into the limits together. Uncomment the
  `servers` block in `Caddyfile.example` and enter the ranges your CDN
  publishes, and restrict the inbound rules to the same ranges.

To verify, send repeated requests to a rate-limited endpoint with a different
fake IP header each time:

```bash
for i in $(seq 1 260); do
  curl -s -o /dev/null -w "%{http_code}\n" -H "CF-Connecting-IP: 10.1.$((i / 200)).$((i % 200))" https://example.com/api/practice/status
done | sort | uniq -c
```

Within one minute you should see 240 responses with `401` (not logged in) and 20
with `429`. If all 260 return `401`, spoofed IP headers are reaching the app.

## Backups

```bash
docker compose -f deploy/docker-compose.example.yml exec -T app node scripts/backup-db.mjs /var/lib/riichi-platform/backups/app-YYYYMMDD-HHMMSS.sqlite
```

The script creates the folder. Keep off-site copies as well. In `app/`,
`node scripts/restore-check.mjs <file>` checks that a backup is intact and holds
the tables of this application; before you rely on it, try it once on a copy.

## Updating

Make a backup first. Migrations run by themselves when the app starts. A database
made by the version of June 2026 cannot be upgraded: put it aside, do not delete
it, and begin with a new one.

```bash
docker compose -f deploy/docker-compose.example.yml config --quiet
docker compose -f deploy/docker-compose.example.yml build app
docker compose -f deploy/docker-compose.example.yml up -d --force-recreate app caddy
docker compose -f deploy/docker-compose.example.yml ps
```

Before swapping in a new question bank, check whether it matches the existing
database: `DB_PATH=... ARENA_BANK_ROOT=... node scripts/arena-bank-check.mjs`
runs read-only and reports how many already-answered questions would be missing.
Do not delete `private-data/app/` unless you intend to wipe all accounts and
answers.
