// What the site owner sees and decides about the arena, behind the admin login of the site:
// who is playing right now and how it is going, and the latest answers (`live`); how busy the last
// two weeks were (`trend`); every round there ever was, and any of them question by question
// (`rounds`, `round`); every player with name, points and place, his curve and his strong and weak
// kinds (`players`, `player`); every answer of a player, with what it was worth; results that look
// odd; which accounts belong to one person; how people and the machine team do in every kind; how many
// new questions are left; questions taken out; and where people were right and the machine team was
// not. Names themselves are changed through the identity routes the site already has
// (/api/admin/identities/:id/nickname). Every decision goes to the audit log.
//
// A question somebody has not answered yet is shown without its answer here too.

const { chanceOf, machineAnswer, pointsOf } = require("../public/arena-core");

const PAGE = 25;
const NOW_MS = 5 * 60000; // whoever has done something within so long counts as playing right now
const DAYS = 14;
const CURVE = 240; // points of a player's curve; more are thinned out
const WAITING = 40; // unfinished rounds nobody is at, the most urgent first; the page asks every few seconds, so it gets no more than it can show
const DECISIONS = { hide: "hide", clear: "clear", auto: null }; // what goes into arena_players.review

// A decision about a player, written down with who made it. Also used by scripts/arena-review.mjs.
function decide({ db, id, nowIso, actor }, number, action) {
  const row = db.prepare("SELECT identity_id FROM arena_players WHERE number = ? AND number > 0").get(number);
  if (!row) return false;
  if (action === "split") db.prepare("UPDATE arena_players SET person = number WHERE number = ?").run(number); // two strangers with the same phone on one network
  else db.prepare("UPDATE arena_players SET review = ? WHERE number = ?").run(DECISIONS[action], number);
  db.prepare("INSERT INTO audit_logs (id, actor_type, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, 'admin', ?, ?, 'arena_player', ?, ?, ?)")
    .run(id("aud"), actor, `arena_${action}`, row.identity_id, JSON.stringify({ number }), nowIso());
  return true;
}

// Where people were right and the machine team was not, the biggest differences first. `counted`:
// 1 played for points, 0 an old question, -1 taken out later. `machineDropped`: the machine team
// had passed this one in the round.
function beatenList(db, getItem) {
  return db.prepare(`
    SELECT a.question_id, a.mode, a.sit, a.room, a.answer_json, a.points, a.machine_points, a.elapsed_ms, a.answered_at, a.counted, a.machine_dropped, r.status, p.number, p.skill
    FROM arena_answers a JOIN arena_rounds r ON r.id = a.round_id JOIN arena_players p ON p.identity_id = a.identity_id
    WHERE a.swapped = 0 AND a.forfeited = 0 AND a.points > a.machine_points AND r.gain IS NOT NULL
    ORDER BY a.mode, a.sit, a.points - a.machine_points DESC, a.answered_at
  `).all().map((row) => {
    const item = getItem(row.question_id);
    return item && { id: row.question_id, player: Number(row.number), playerPoints: pointsOf(row.skill), seconds: Math.round(row.elapsed_ms / 1000), answeredAt: row.answered_at, answer: JSON.parse(row.answer_json), points: Number(row.points), machinePoints: Number(row.machine_points), counted: Number(row.counted), machineDropped: Boolean(row.machine_dropped), roundOver: row.status !== "active", question: item.q, truth: item.a };
  }).filter(Boolean);
}

function createArenaAdmin({ db, id, nowIso, json, readJson, dayStart, board, bank, unused, withdrawn, withdraw, nicknames, nameFor, deadlineOf, inspect, idleHours }) {
  const count = (sql, ...args) => Number(db.prepare(sql).get(...args).n);

  function summary() {
    const { players, beaten } = board.standingOf("");
    const cells = {};
    for (const [cell, ids] of Object.entries(bank.cells)) {
      const [mode, sit, room] = cell.split("|");
      const row = (cells[`${mode}|${sit}`] ||= { mode, sit, rooms: {} });
      row.rooms[room] = { questions: ids.length, unused: unused[cell] };
    }
    return {
      nicknames, rooms: bank.rooms, ranked: players, beaten,
      players: count("SELECT COUNT(*) AS n FROM arena_players WHERE number > 0 AND answered > 0"),
      waiting: count("SELECT COUNT(*) AS n FROM arena_players WHERE review = 'auto'"),
      named: count("SELECT COUNT(*) AS n FROM arena_players p JOIN identities i ON i.id = p.identity_id WHERE i.nickname IS NOT NULL"),
      answersToday: count("SELECT COUNT(*) AS n FROM arena_answers WHERE answered_at >= ? AND swapped = 0 AND forfeited = 0", dayStart()),
      playersToday: count("SELECT COUNT(DISTINCT identity_id) AS n FROM arena_answers WHERE answered_at >= ?", dayStart()),
      live: count("SELECT COUNT(*) AS n FROM arena_rounds WHERE status = 'active'"),
      stock: Object.values(cells), withdrawn: [...withdrawn].map(questionOf).filter(Boolean),
    };
  }

  // ----- right now -----------------------------------------------------------------------

  const kindOf = (qid) => { const [mode, sit, room] = String(bank.cellFor(qid)?.cell || "").split("|"); return { mode: mode || null, sit: sit || null, room: room || null }; };
  const split = (text) => (text ? text.split(",") : null);
  const HEAD = "r.id, r.identity_id, r.mode, r.modes, r.sits, r.rooms, r.size, r.points, r.machine_points, r.gain, r.status, r.result, r.late, r.waiting, r.started_at, r.issued_at, r.completed_at, p.number, p.skill, i.nickname";
  const FROM = "FROM arena_rounds r JOIN arena_players p ON p.identity_id = r.identity_id LEFT JOIN identities i ON i.id = r.identity_id";
  // One round in one line: who, what, how far, the score, and every question as a mark.
  function lineOf(row) {
    const marks = db.prepare("SELECT seq, mode, swapped, points, machine_points, machine_dropped, forfeited, elapsed_ms FROM arena_answers WHERE round_id = ? ORDER BY seq").all(row.id)
      .map((x) => ({ mode: x.mode, passed: Boolean(x.swapped), given: Boolean(x.forfeited), points: Number(x.points), machine: Number(x.machine_points), dropped: Boolean(x.machine_dropped), seconds: Math.round(x.elapsed_ms / 100) / 10 }));
    const active = row.status === "active";
    return {
      id: row.id, number: Number(row.number), name: nameFor(row.nickname, row.identity_id), points: pointsOf(row.skill), mode: row.mode, modes: split(row.modes), sits: split(row.sits), rooms: split(row.rooms), size: Number(row.size),
      answered: marks.filter((x) => !x.passed && !x.given).length, mine: Number(row.points), machine: Number(row.machine_points), gain: Number(row.gain), marks,
      status: row.status, result: row.result, late: Boolean(row.late), waiting: active && Boolean(row.waiting) /* he has not turned up the next question yet */, startedAt: row.started_at, issuedAt: row.issued_at, endedAt: row.completed_at, deadline: active ? deadlineOf(row.issued_at) : null,
    };
  }

  // A day of the site, from midnight UTC+8; `back`: how many days ago. One that is over does not change any more and is added up once.
  const days = new Map();
  function dayOf(back) {
    const from = new Date(Date.parse(dayStart()) - back * 86400000).toISOString();
    if (!back) return addUp(from);
    if (!days.has(from)) days.set(from, addUp(from));
    return days.get(from);
  }
  function addUp(from) {
    const to = new Date(Date.parse(from) + 86400000).toISOString(), ended = db.prepare("SELECT result, COUNT(*) AS n FROM arena_rounds WHERE completed_at >= ? AND completed_at < ? AND result IS NOT NULL AND gain IS NOT NULL GROUP BY result").all(from, to), of = (...names) => ended.filter((x) => names.includes(x.result)).reduce((sum, x) => sum + Number(x.n), 0);
    return {
      answers: count("SELECT COUNT(*) AS n FROM arena_answers WHERE answered_at >= ? AND answered_at < ? AND swapped = 0 AND forfeited = 0", from, to), players: count("SELECT COUNT(DISTINCT identity_id) AS n FROM arena_answers WHERE answered_at >= ? AND answered_at < ? AND forfeited = 0", from, to),
      won: of("win"), drawn: of("draw"), lost: of("loss", "resigned"),
    };
  }

  function live() {
    const now = nowIso(), line = new Date(Date.parse(now) - NOW_MS).toISOString(), some = (which, order, most) => db.prepare(`SELECT ${HEAD}, r.order_json ${FROM} WHERE r.status = 'active' AND r.issued_at ${which} ? ORDER BY r.issued_at ${order} LIMIT ?`).all(line, most);
    const rows = [...some(">", "DESC", 60), ...some("<=", "ASC", WAITING)];
    return {
      now, idleHours, playing: count("SELECT COUNT(*) AS n FROM arena_rounds WHERE status = 'active' AND issued_at > ?", line), left: count("SELECT COUNT(*) AS n FROM arena_rounds WHERE status = 'active' AND issued_at <= ?", line), today: dayOf(0), yesterday: dayOf(1), waiting: count("SELECT COUNT(*) AS n FROM arena_players WHERE review = 'auto'"),
      rounds: rows.map((row) => { const x = lineOf(row); return { ...x, playing: row.issued_at > line, asked: x.waiting ? {} : kindOf(JSON.parse(row.order_json)[x.marks.length]) }; }),
      answers: db.prepare(`
        SELECT a.round_id, a.seq, a.identity_id, a.question_id, a.answer_json, a.points, a.machine_points, a.swapped, a.forfeited, a.gain, a.elapsed_ms, a.answered_at, r.status, r.late, p.number, i.nickname
        FROM arena_answers a JOIN arena_rounds r ON r.id = a.round_id JOIN arena_players p ON p.identity_id = a.identity_id LEFT JOIN identities i ON i.id = a.identity_id
        ORDER BY a.answered_at DESC, a.seq DESC LIMIT 30
      `).all().map((row) => {
        const item = bank.get(row.question_id), over = row.status !== "active", passed = Boolean(row.swapped), given = Boolean(row.forfeited), told = item && !given && (over || !passed); // no answer to what is still closed to the player
        return { round: row.round_id, seq: Number(row.seq), number: Number(row.number), name: nameFor(row.nickname, row.identity_id), at: row.answered_at, seconds: Math.round(row.elapsed_ms / 100) / 10, passed, given, late: given && Boolean(row.late), answer: JSON.parse(row.answer_json), points: Number(row.points), machinePoints: Number(row.machine_points), gain: Number(row.gain), ...(item ? { mode: item.q.mode, sit: item.q.sit, room: item.q.room, me: item.q.me } : {}), right: told ? item.a.right : null, machine: told ? machineAnswer(item) : null };
      }),
      names: db.prepare(`
        SELECT p.number, i.id AS identity_id, i.nickname, i.nickname_set_at AS at FROM identities i LEFT JOIN arena_players p ON p.identity_id = i.id
        WHERE i.nickname IS NOT NULL ORDER BY i.nickname_set_at DESC LIMIT 12
      `).all().map((x) => ({ number: x.number === null ? null : Number(x.number), identityId: x.identity_id, nickname: x.nickname, at: x.at })),
    };
  }

  // How busy it was: the last two weeks by the day, the last 24 hours by the hour.
  function trend() {
    const from = new Date(Date.parse(dayStart()) - (DAYS - 1) * 86400000).toISOString(), lately = new Date(Math.floor(Date.parse(nowIso()) / 3600000) * 3600000 - 23 * 3600000).toISOString();
    return {
      from, days: DAYS,
      hours: db.prepare("SELECT substr(answered_at, 1, 13) AS hour, COUNT(*) AS n, COUNT(DISTINCT identity_id) AS people FROM arena_answers WHERE answered_at >= ? AND swapped = 0 AND forfeited = 0 GROUP BY hour ORDER BY hour").all(lately).map((x) => [`${x.hour}:00:00.000Z`, Number(x.n), Number(x.people)]),
      byDay: Array.from({ length: DAYS }, (_, back) => ({ back, ...dayOf(back) })).reverse(),
    };
  }

  // ----- rounds --------------------------------------------------------------------------

  const paged = (total, params) => { const pages = Math.max(1, Math.ceil(total / PAGE)); return { total, pages, page: Math.min(pages, Math.max(1, Number(params.get("page")) || 1)) }; };
  const ROUND_SORTS = { started: "r.started_at", ended: "COALESCE(r.completed_at, r.issued_at)", gain: "r.gain", mine: "r.points * 1.0 / r.size", size: "r.size" };
  function rounds(params, identityId = null) {
    const query = String(params.get("q") || "").trim().slice(0, 60), show = String(params.get("show") || "all"), where = ["r.gain IS NOT NULL", "r.status <> 'void'"], args = [];
    if (identityId) { where.push("r.identity_id = ?"); args.push(identityId); }
    if (show === "active") where.push("r.status = 'active'");
    if (["win", "draw", "loss"].includes(show)) { where.push("r.result = ?"); args.push(show); }
    if (show === "resigned" || show === "late") where.push(`r.result = 'resigned' AND r.late = ${show === "late" ? 1 : 0}`); // gave up, or ran out of time
    if (query) {
      const plain = nameFor(null, "x").replace(/[0-9a-f]+$/i, ""), tail = query.startsWith(plain) ? query.slice(plain.length) : query; // default names are not stored: they are worked out from the account
      where.push("(r.id = ? OR i.nickname LIKE ? ESCAPE '\\' OR CAST(p.number AS TEXT) = ? OR r.identity_id IN (SELECT value FROM json_each(?)))");
      args.push(query, `%${query.replace(/[\\%_]/g, "\\$&")}%`, query.replace(/^0+(?=\d)/, ""), JSON.stringify(tail ? db.prepare("SELECT identity_id FROM arena_players WHERE number > 0").all().map((x) => x.identity_id).filter((who) => nameFor(null, who).endsWith(tail)) : []));
    }
    const sort = Object.hasOwn(ROUND_SORTS, params.get("sort")) ? params.get("sort") : "ended", sql = `${FROM} WHERE ${where.join(" AND ")}`, order = `ORDER BY ${ROUND_SORTS[sort]} ${params.get("dir") === "up" ? "ASC" : "DESC"}, r.started_at DESC`;
    const at = paged(count(`SELECT COUNT(*) AS n ${sql}`, ...args), params);
    return { ...at, sort, rounds: db.prepare(`SELECT ${HEAD} ${sql} ${order} LIMIT ? OFFSET ?`).all(...args, PAGE, (at.page - 1) * PAGE).map(lineOf) };
  }

  // One round question by question, as the player sees it, with the time he took for each.
  function round(roundId) {
    const found = inspect(roundId), row = found && db.prepare(`SELECT ${HEAD} ${FROM} WHERE r.id = ?`).get(roundId);
    if (!row) return null;
    const ids = JSON.parse(db.prepare("SELECT order_json FROM arena_rounds WHERE id = ?").get(roundId).order_json), line = lineOf(row);
    return { ...found, now: nowIso(), line, questions: line.marks.map((x, seq) => ({ id: ids[seq], seconds: x.seconds })) };
  }

  // ----- players -------------------------------------------------------------------------

  function player(number) {
    const row = db.prepare("SELECT identity_id FROM arena_players WHERE number = ? AND number > 0").get(number);
    if (!row) return null;
    const list = players(new URLSearchParams({ q: row.identity_id })).players[0], { player: now } = board.standingOf(row.identity_id);
    const gains = db.prepare("SELECT a.gain, a.answered_at FROM arena_answers a JOIN arena_rounds r ON r.id = a.round_id WHERE a.identity_id = ? AND r.gain IS NOT NULL ORDER BY a.answered_at, a.round_id, a.seq").all(row.identity_id);
    let sum = pointsOf(0); const curve = gains.map((x, i) => [i + 1, sum += Number(x.gain), x.answered_at]), every = Math.ceil(curve.length / CURVE) || 1;
    const seconds = db.prepare("SELECT elapsed_ms AS ms FROM arena_answers WHERE identity_id = ? AND swapped = 0 AND forfeited = 0 ORDER BY elapsed_ms").all(row.identity_id).map((x) => Math.round(x.ms / 1000)), at = (share) => (seconds.length ? seconds[Math.floor(share * (seconds.length - 1))] : null);
    return {
      player: list, start: pointsOf(0), curve: curve.filter((_, i) => i % every === 0 || i === curve.length - 1), pace: { middle: at(0.5), slow: at(0.9), least: at(0), most: at(1) },
      proof: now.proof, spread: now.spread, byMode: board.modesOf(row.identity_id).map((x) => ({ mode: x.mode, answered: x.answered, points: x.alone, rank: x.rank, players: x.players })), resigned: now.resigned, onSame: now.onSame,
    };
  }

  const PLAYER_SORTS = { points: (x) => x.skill, answered: (x) => x.answered, recent: (x) => Date.parse(x.last_seen_at || x.updated_at || x.created_at), won: (x) => x.won / Math.max(1, x.won + x.drawn + x.lost), got: (x) => { const s = Object.values(JSON.parse(x.state).by || {}).reduce((sum, y) => [sum[0] + (y.got || 0), sum[1] + (y.said || 0)], [0, 0]); return s[1] ? s[0] / s[1] : -1; } };
  function players(params) {
    const query = String(params.get("q") || "").trim().toLowerCase().slice(0, 60);
    const show = String(params.get("show") || "all");
    let rows = db.prepare(`
      SELECT p.number, p.identity_id, p.person, p.skill, p.state, p.answered, p.won, p.drawn, p.lost, p.review, p.created_at, p.updated_at,
             i.nickname, i.nickname_locked AS locked, i.nickname_set_at AS named_at, i.excluded_from_board AS excluded, i.last_seen_at,
             (SELECT r.id FROM arena_rounds r WHERE r.identity_id = p.identity_id AND r.status = 'active') AS live, (SELECT r.issued_at FROM arena_rounds r WHERE r.identity_id = p.identity_id AND r.status = 'active') AS live_at, (SELECT r.waiting FROM arena_rounds r WHERE r.identity_id = p.identity_id AND r.status = 'active') AS live_waiting
      FROM arena_players p LEFT JOIN identities i ON i.id = p.identity_id WHERE p.number > 0
    `).all();
    if (query) rows = rows.filter((row) => [String(row.number), String(row.number).padStart(4, "0"), row.nickname, nameFor(null, row.identity_id), row.identity_id].some((value) => String(value || "").toLowerCase().includes(query)));
    if (show === "named") rows = rows.filter((row) => row.nickname);
    if (show === "off") rows = rows.filter(board.isOff);
    if (show === "waiting") rows = rows.filter((row) => row.review === "auto");
    if (show === "live") rows = rows.filter((row) => row.live);
    const sort = Object.hasOwn(PLAYER_SORTS, params.get("sort")) ? params.get("sort") : null, up = params.get("dir") === "up" ? 1 : -1;
    // the newest names first when looking at names, results waiting for a decision before everything else
    if (sort) { const key = new Map(rows.map((row) => [row, PLAYER_SORTS[sort](row)])); rows.sort((a, b) => up * (key.get(a) - key.get(b)) || a.number - b.number); }
    else if (show === "named") rows.sort((a, b) => String(b.named_at || "").localeCompare(String(a.named_at || "")) || a.number - b.number);
    else rows.sort((a, b) => (b.review === "auto") - (a.review === "auto") || (b.answered > 0) - (a.answered > 0) || b.skill - a.skill || a.number - b.number);
    const { total, pages, page } = paged(rows.length, params);
    const pace = db.prepare("SELECT AVG(elapsed_ms) AS ms FROM arena_answers WHERE identity_id = ? AND swapped = 0 AND forfeited = 0");
    return {
      total, page, pages, sort,
      players: rows.slice((page - 1) * PAGE, page * PAGE).map((row) => {
        const { player } = board.standingOf(row.identity_id);
        return {
          number: Number(row.number), identityId: row.identity_id, name: nameFor(row.nickname, row.identity_id), nickname: row.nickname || null, nicknameLocked: Boolean(row.locked), namedAt: row.named_at,
          points: player.points, rank: player.rank, why: player.why, answered: Number(row.answered), won: Number(row.won), drawn: Number(row.drawn), lost: Number(row.lost), ledger: player.ledger, got: player.proof.got, theirs: player.proof.theirs, chose: player.proof.chose, live: row.live && { id: row.live, issuedAt: row.live_at, waiting: Boolean(row.live_waiting), playing: Date.parse(nowIso()) - Date.parse(row.live_at) < NOW_MS },
          seconds: row.answered ? Math.round(pace.get(row.identity_id).ms / 100) / 10 : null, review: row.review, excluded: Boolean(row.excluded), person: Number(row.person), createdAt: row.created_at, lastSeenAt: row.last_seen_at || row.updated_at,
        };
      }),
    };
  }

  // A question in the owner's words: which kind, what was right, what the machine team said, how people did.
  function questionOf(qid) {
    const item = bank.get(qid);
    if (!item) return null;
    const played = db.prepare("SELECT COUNT(*) AS n, SUM(points > 0) AS good, SUM(counted = 1) AS counted FROM arena_answers WHERE question_id = ? AND swapped = 0 AND forfeited = 0").get(qid);
    return { id: qid, mode: item.q.mode, sit: item.q.sit, room: item.q.room, me: item.q.me, right: item.a.right, machine: machineAnswer(item), waits: item.a.waits, best: chanceOf(item.q, item.k, machineAnswer(item)), withdrawn: withdrawn.has(qid), faulty: Boolean(item.k.void), played: Number(played.n), good: Number(played.good || 0) };
  }

  // One player's answers, the newest first: what the owner needs to judge a result or a complaint.
  function answers(number, params) {
    const who = db.prepare("SELECT p.identity_id, i.nickname FROM arena_players p LEFT JOIN identities i ON i.id = p.identity_id WHERE p.number = ? AND p.number > 0").get(number);
    if (!who) return null;
    const total = count("SELECT COUNT(*) AS n FROM arena_answers WHERE identity_id = ?", who.identity_id), pages = Math.max(1, Math.ceil(total / PAGE)), page = Math.min(pages, Math.max(1, Number(params.get("page")) || 1));
    const rows = db.prepare(`
      SELECT a.round_id, a.seq, a.question_id, a.answer_json, a.points, a.machine_points, a.swapped, a.forfeited, a.counted, a.gain, a.chance, a.elapsed_ms, a.answered_at, r.mode, r.modes, r.size, r.started_at, r.result
      FROM arena_answers a JOIN arena_rounds r ON r.id = a.round_id WHERE a.identity_id = ? ORDER BY a.answered_at DESC, a.seq DESC LIMIT ? OFFSET ?
    `).all(who.identity_id, PAGE, (page - 1) * PAGE);
    return {
      number, name: nameFor(who.nickname, who.identity_id), total, page, pages,
      answers: rows.map((row) => ({
        question: questionOf(row.question_id) || { id: row.question_id }, round: row.round_id, roundMode: row.mode, roundModes: row.modes ? row.modes.split(",") : null, roundSize: Number(row.size), roundStartedAt: row.started_at, roundResult: row.result, seq: Number(row.seq), at: row.answered_at, seconds: Math.round(row.elapsed_ms / 100) / 10,
        answer: JSON.parse(row.answer_json), points: Number(row.points), machinePoints: Number(row.machine_points), passed: Boolean(row.swapped), resigned: Boolean(row.forfeited), counted: Number(row.counted), gain: Number(row.gain), chance: row.chance === null ? null : Number(row.chance),
      })),
    };
  }

  const log = (admin, action, type, target, details) => db.prepare("INSERT INTO audit_logs (id, actor_type, actor_id, action, target_type, target_id, details_json, created_at) VALUES (?, 'admin', ?, ?, ?, ?, ?, ?)").run(id("aud"), admin.id, action, type, target, JSON.stringify(details), nowIso());

  async function handle(req, res, url, admin, csrf) {
    const route = url.pathname.slice("/api/admin/arena/".length);
    if (!url.pathname.startsWith("/api/admin/arena/")) return false;
    if (req.method === "GET" && route === "summary") return json(res, 200, { ...summary(), csrf });
    if (req.method === "GET" && route === "live") return json(res, 200, { ...live(), csrf });
    if (req.method === "GET" && route === "trend") return json(res, 200, { ...trend(), csrf });
    if (req.method === "GET" && route === "kinds") return json(res, 200, { kinds: board.kinds(), csrf });
    if (req.method === "GET" && route === "rounds") return json(res, 200, { ...rounds(url.searchParams), csrf });
    const turn = /^rounds\/([A-Za-z0-9_-]{1,60})$/.exec(route), whole = /^players\/(\d{1,9})\/(profile|rounds)$/.exec(route);
    if (req.method === "GET" && turn) {
      const found = round(turn[1]);
      return found ? json(res, 200, { ...found, csrf }) : json(res, 404, { error: "没有这一轮。", csrf });
    }
    if (req.method === "GET" && whole) {
      const who = db.prepare("SELECT identity_id FROM arena_players WHERE number = ? AND number > 0").get(Number(whole[1])), found = who && (whole[2] === "rounds" ? rounds(url.searchParams, who.identity_id) : player(Number(whole[1])));
      return found ? json(res, 200, { ...found, csrf }) : json(res, 404, { error: "没有这个选手。", csrf });
    }
    if (req.method === "GET" && route === "players") return json(res, 200, { ...players(url.searchParams), csrf });
    if (req.method === "GET" && route === "beaten.json") return json(res, 200, { questions: beatenList(db, bank.get) }, { "Content-Disposition": `attachment; filename="arena-beaten-${nowIso().slice(0, 10)}.json"` });
    const one = /^players\/(\d{1,9})\/answers$/.exec(route), about = /^questions\/([A-Za-z0-9_-]{1,40})$/.exec(route), match = /^players\/(\d{1,9})$/.exec(route);
    if (req.method === "GET" && one) {
      const list = answers(Number(one[1]), url.searchParams);
      return list ? json(res, 200, { ...list, csrf }) : json(res, 404, { error: "没有这个选手。", csrf });
    }
    if (req.method === "GET" && about) {
      const question = questionOf(about[1]);
      return question ? json(res, 200, { question, csrf }) : json(res, 404, { error: "没有这道题。", csrf });
    }
    if (req.method === "POST" && about) {
      const action = String((await readJson(req))?.action || "");
      if (!["withdraw", "restore"].includes(action)) return json(res, 400, { error: "不认识的操作。", csrf });
      if (!questionOf(about[1])) return json(res, 404, { error: "没有这道题。", csrf });
      if (questionOf(about[1]).faulty) return json(res, 409, { error: "这道题查出有毛病，已经永久停用：以后不出，两边也都不算它。不能再下架，也不能放回去。", csrf });
      const done = withdraw(about[1], action === "withdraw");
      if (done) log(admin, `arena_question_${action}`, "arena_question", about[1], questionOf(about[1]));
      return json(res, 200, { ok: true, changed: done, csrf });
    }
    if (req.method === "POST" && match) {
      const action = String((await readJson(req))?.action || "");
      if (action !== "split" && !Object.hasOwn(DECISIONS, action)) return json(res, 400, { error: "不认识的操作。", csrf });
      if (!decide({ db, id, nowIso, actor: admin.id }, Number(match[1]), action)) return json(res, 404, { error: "没有这个选手。", csrf });
      board.refresh();
      return json(res, 200, { ok: true, csrf });
    }
    return false;
  }

  return { handle };
}

module.exports = { DECISIONS, beatenList, createArenaAdmin, decide };
