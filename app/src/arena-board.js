// Reading arena: the players, the ladder, the leaderboard and each player's own record.
//
// The ladder is meant to measure reading and nothing else, and to do it quickly: most people
// play one round and leave. Right or wrong is mostly luck over twenty questions, so to begin
// with a question is settled mainly by how good the choice was, given what the table showed.
// How good a choice was is the machine team's own estimate, though, and what a player sees and
// the machine team does not can only show in the results: the more questions somebody has
// answered, the more his real results count (public/arena-core.js has the formula). Playing
// more does not lift anybody and random clicking sinks to the bottom.
// The machine team (number 0) began at 1500 like everybody else, answers every question anybody
// is dealt and is settled by the same formula, right or wrong. But the points are for ranking
// people, and it takes no part in that: how good a choice was is its own estimate, so its points
// would be its own judgement of itself. The page shows its share of right answers and keeps the
// points in small print, for whoever opens the details.
// It is the champion until the account (below), which goes by what really came of the answers and
// by nothing the machine team says, names somebody better; if it names several, the one with the
// most points is the champion. That is worked out every time, not written down anywhere.
// Over many questions somebody who always makes the best choice and has ordinary luck goes to
// about 2500, somebody who only goes by suji, walls and tile counts to about 900.
// (The column `rival` is not used any more.)
//
// Everybody is on the board from the first answer of his own on, where his points put him. A place (a
// number, and with it the chance to be the first) is for whoever has answered FEW questions: everybody
// starts at 1500, and after a handful of answers nobody has moved far from there.
// Those with fewer are listed between the others, paler and without a number, and count in nobody's place.
// The boards of one kind go by the same rule (`few` in arena-core.js).
// A question he gave up on, or left lying
// until the time ran out, costs points like a wrong answer, or walking away would be the cheapest way past
// a hard one. But he did not answer it, so it proves nothing: it puts nobody on the board, it is in no
// count of answers, no share right and no comparison, and in the account below it is treated like a
// pass. That a player is ahead of the machine team is another matter: one round is mostly luck, and
// stopping after a lucky one proves nothing.
// So every player also has an account against the machine team, question by question since the
// very first, that cannot be reset. It names a winner only when luck can hardly explain the
// lead any more, however often somebody looks and whenever he stops, and takes the name back when
// the lead is gone (newLedger in arena-core.js).
//
// Players go by the name the whole site gives them (`nameFor`): the default one, or the nickname
// they picked on the front page if nicknames are open. The number is for the site owner.
//
// A kind of question can be played before its scoring is ready (NEW in arena-core.js; there is none
// at the moment). Answers to it move
// nothing here; what is told about it is the rounds won and lost, and how many were right, for each
// reading by itself (`fightBoard`). Once it has its scoring, `replay` counts them from the first one on.
//
// Accounts that belong to the same person share one place: the one that has answered most.
// Who belongs together is decided once, when an account plays its first round, so nobody can
// attach himself to somebody else's account later.
//
// Reading has a ceiling: nobody can know a hidden hand. An account whose results no reader
// could have is taken off the board, with the accounts the same person opened after it, and
// stays off until the site owner has looked at it (scripts/arena-review.mjs).

const crypto = require("node:crypto");
const { FEW, THEMES, chanceOf, enter, fullOf, ledgerView, machineAnswer, makeLadder, newLedger, pointsOf, scored } = require("../public/arena-core");

const MACHINE = ""; // the identity_id of number 0
const TOP = 10; // so many with a place are listed
const FAINT = 10; // and so many without one, at most, where their points put them
const LISTED = 200;
const FIGHTS = 3; // rounds of one kind it takes before the share won says anything

function createArenaBoard({ db, nowIso, modes, nameFor, cacheMs = 5000 }) {
  const ladder = makeLadder(), fresh = ladder.fresh();
  let cache = null;
  const rowOf = (identityId) => db.prepare("SELECT * FROM arena_players WHERE identity_id = ?").get(identityId);

  // The next number goes to `identityId`, once. `others` are accounts of the same person.
  function join(identityId, others = [], number = null) {
    if (rowOf(identityId)) return;
    const people = others.map(rowOf).filter(Boolean).map((row) => Number(row.person));
    db.prepare("INSERT INTO arena_players (number, identity_id, created_at, skill, state, ledger) VALUES (?, ?, ?, ?, ?, ?)").run(number, identityId, nowIso(), ladder.overall(fresh), JSON.stringify(fresh), JSON.stringify(newLedger()));
    db.prepare("UPDATE arena_players SET person = COALESCE(?, number) WHERE identity_id = ?").run(people.length ? Math.min(...people) : null, identityId);
  }
  join(MACHINE, [], 0);

  // ----- the ladder. Both functions run inside the caller's transaction. -----------------

  const short = (value) => JSON.stringify(value, (_, x) => (typeof x === "number" ? Number(x.toPrecision(9)) : x));

  // One question as both sides played it. How good each choice was (`value`) and what came of it
  // (`result`) are shares of the full points, 0 to 1. Both values come from the same function, so
  // the same answer is always worth the same to both. A passed question has no `seen`; one he gave up
  // on, or ran out of time on, is worth nothing (`quit`: it costs as much as a wrong answer, but he did not answer it).
  function sidesOf(item, row) {
    const full = fullOf(item.q.mode), team = machineAnswer(item);
    return {
      kind: `${item.q.mode}|${item.q.sit}`,
      seen: row.swapped ? null : { value: row.answer === null ? 0 : chanceOf(item.q, item.k, row.answer), result: row.points / full, quit: row.answer === null },
      team: { value: chanceOf(item.q, item.k, team), result: row.machine / full },
    };
  }

  // Settles one question. `row`: answer, points, machine (points of the machine team), swapped.
  // A passed question is no answer, but it is not free either: it goes down as a choice worse than
  // the player's usual ones, the more so the more he passes of that kind.
  // The machine team has answered in any case, and what it got counts for it just the same.
  function settle(identityId, item, row) {
    if (!scored(item.q.mode)) return still(identityId);
    const { kind, seen, team } = sidesOf(item, row), before = rowOf(identityId), state = JSON.parse(before.state), said = Boolean(seen) && !seen.quit; // `said`: he gave an answer
    const after = ladder.rate(state, kind, item.k, seen, team.result);
    after.team = said ? ladder.rate(state.team || fresh, kind, item.k, team, team.result) : state.team; // what the machine team would have on the questions this player answered
    db.prepare("UPDATE arena_players SET skill = ?, state = ?, answered = answered + ?, updated_at = ?, review = ? WHERE identity_id = ?")
      .run(ladder.overall(after), short(after), said ? 1 : 0, nowIso(), before.review || (ladder.impossible(after) ? "auto" : null), identityId); // once off, a few bad answers do not bring it back
    const machine = rowOf(MACHINE), defended = ladder.rate(JSON.parse(machine.state), kind, item.k, team, team.result);
    db.prepare("UPDATE arena_players SET skill = ?, state = ?, answered = answered + 1, updated_at = ? WHERE identity_id = ?").run(ladder.overall(defended), short(defended), nowIso(), MACHINE);
    compare(identityId, said ? seen.result - team.result : ladder.passed(state, kind, item.k) - item.k.high, !said);
    const alone = (x) => pointsOf(ladder.alone(x, item.q.mode)); // his points on the board of this kind of question: worked out apart from the overall ones, from this kind alone
    const gain = pointsOf(ladder.overall(after)) - pointsOf(before.skill), choice = seen ? pointsOf(ladder.chosen(state, kind, item.k, seen)) - pointsOf(before.skill) : 0;
    return { gain, split: seen ? [choice, gain - choice] : null /* what the choice itself moved, and what came of it */, pointsBefore: pointsOf(before.skill), expected: ladder.expected(state, kind, item.k), chance: seen ? seen.value : null, machineGain: pointsOf(ladder.overall(defended)) - pointsOf(machine.skill), own: { mode: item.q.mode, points: alone(after), gain: alone(after) - alone(state), need: ladder.needs(after, item.q.mode) } };
  }

  // The account against the machine team. `gap`: what the player got minus what the machine team got;
  // for a question he did not answer (passed, given up, out of time), what it is worth to him minus what the machine team gets there on average
  // (the chance of its answer). Not what it really got this time: it would be luck he had no part
  // in, and by it a pass could make somebody the champion.
  function compare(identityId, gap, passed) {
    for (const [who, by] of [[identityId, gap], [MACHINE, -gap]]) {
      const ledger = enter(JSON.parse(rowOf(who).ledger), by, !passed ? 0 : who === MACHINE ? -1 : 1);
      db.prepare("UPDATE arena_players SET ledger = ?, beaten = ? WHERE identity_id = ?").run(short(ledger), who === MACHINE ? 0 : ledger.beaten, who);
    }
  }

  // A question that was taken out, or turned out to be faulty, after it had counted: it moves no
  // points and no account, but how many questions somebody has answered and how many he got right
  // stay as they were.
  function aside(identityId, item, row) {
    if (!scored(item.q.mode)) return still(identityId);
    const { kind, seen, team } = sidesOf(item, row), before = rowOf(identityId), machine = rowOf(MACHINE), put = db.prepare("UPDATE arena_players SET state = ?, answered = answered + ?, updated_at = ? WHERE identity_id = ?");
    const told = unmoved(identityId, item, row);
    const state = JSON.parse(before.state);
    put.run(short({ ...ladder.aside(state, kind, item.k, seen, team.result), team: state.team }), seen && !seen.quit ? 1 : 0, nowIso(), identityId);
    put.run(short(ladder.aside(JSON.parse(machine.state), kind, item.k, team, team.result)), 1, nowIso(), MACHINE);
    return told;
  }

  // A question that does not count.
  function unmoved(identityId, item, row) {
    if (!scored(item.q.mode)) return still(identityId);
    const { kind, seen } = sidesOf(item, row), mine = rowOf(identityId);
    return { gain: 0, pointsBefore: pointsOf(mine.skill), expected: ladder.expected(JSON.parse(mine.state), kind, item.k), chance: seen ? seen.value : null, machineGain: 0, own: null };
  }

  // An answer to a kind of question without scoring: nothing moves, and nothing is said about the choice.
  const still = (identityId) => ({ gain: 0, split: null, pointsBefore: pointsOf(rowOf(identityId).skill), expected: null, chance: null, machineGain: 0 });

  // The formula, the difficulty of the questions or the list of withdrawn questions has changed:
  // everybody's points and account are worked out again, answer by answer from the first one on.
  // The answers themselves, the rounds won and lost and what the site owner decided stay as they are.
  function replay(getItem) {
    db.prepare("UPDATE arena_players SET skill = ?, state = ?, ledger = ?, beaten = 0, answered = 0, review = CASE WHEN review = 'auto' THEN NULL ELSE review END").run(ladder.overall(fresh), JSON.stringify(fresh), JSON.stringify(newLedger()));
    const rows = db.prepare("SELECT a.round_id, a.seq, a.identity_id, a.question_id, a.answer_json, a.points, a.machine_points, a.swapped, a.counted FROM arena_answers a JOIN arena_rounds r ON r.id = a.round_id WHERE r.gain IS NOT NULL ORDER BY a.answered_at, a.round_id, a.seq").all();
    const put = db.prepare("UPDATE arena_answers SET gain = ?, expected = ?, chance = ? WHERE round_id = ? AND seq = ?");
    let lost = 0;
    for (const row of rows) {
      const item = getItem(row.question_id);
      if (!item) lost += 1; // only possible when a bank was built without its old questions; arena-bank-check.mjs looks for this before a release
      const told = item && { answer: JSON.parse(row.answer_json), points: Number(row.points), machine: Number(row.machine_points), swapped: Boolean(row.swapped) };
      const { gain, expected, chance } = !item ? { gain: 0, expected: null, chance: null } : (Number(row.counted) === 1 ? settle : Number(row.counted) === -1 ? aside : unmoved)(row.identity_id, item, told);
      put.run(gain, expected, chance, row.round_id, row.seq);
    }
    db.exec("UPDATE arena_rounds SET gain = (SELECT COALESCE(SUM(a.gain), 0) FROM arena_answers a WHERE a.round_id = arena_rounds.id) WHERE gain IS NOT NULL");
    refresh();
    return { answers: rows.length, lost };
  }

  // One round: win, draw, loss or resigned.
  function tally(identityId, result) {
    const mine = { win: "won", draw: "drawn", loss: "lost", resigned: "lost" }[result];
    const theirs = { win: "lost", draw: "drawn", loss: "won", resigned: "won" }[result];
    db.prepare(`UPDATE arena_players SET ${mine} = ${mine} + 1, resigned = resigned + ? WHERE identity_id = ?`).run(result === "resigned" ? 1 : 0, identityId);
    db.prepare(`UPDATE arena_players SET ${theirs} = ${theirs} + 1 WHERE identity_id = ?`).run(MACHINE);
  }

  // ----- the board -----------------------------------------------------------------------

  const isMachine = (row) => row.identity_id === MACHINE;
  const EXCLUDED = "COALESCE((SELECT i.excluded_from_board FROM identities i WHERE i.id = p.identity_id), 0) AS excluded, (SELECT i.nickname FROM identities i WHERE i.id = p.identity_id) AS nickname";
  const isHidden = (row) => Boolean(row.excluded) || row.review === "hide" || row.review === "auto";

  // What a player's `state` and `ledger` say, worked out once and kept until his row changes. They are
  // several thousand characters of JSON for every player, and every board needs all of them: read
  // afresh each time, the end of every round would keep the whole site waiting, the longer the more
  // players there are. Whatever changes a state or a ledger writes `updated_at` along with it.
  const books = new Map(), WITHOUT = "p.number, p.identity_id, p.person, p.skill, p.answered, p.won, p.drawn, p.lost, p.resigned, p.beaten, p.review, p.updated_at"; // the row without its two long columns
  const markOf = (row) => [row.updated_at, row.skill, row.answered, row.beaten].join("|");
  function bookOf(row) {
    const mark = markOf(row), kept = books.get(row.identity_id);
    if (kept && kept.mark === mark) return kept;
    const { state: text, ledger: account } = row.state === undefined ? rowOf(row.identity_id) : row, state = JSON.parse(text), proof = ladder.proof(state), boards = {};
    if (!isMachine(row)) for (const x of ladder.byMode(state)) if (!x.need.n) boards[x.mode] = { points: x.alone, told: { sides: x.sides, few: x.few, due: x.due, ...proof.modes.find((y) => y.mode === x.mode) } }; // the boards of one kind he is on
    const book = { mark, boards, ledger: ledgerView(JSON.parse(account)), spread: ladder.spread(state), proof, onSame: isMachine(row) ? null : pointsOf(ladder.overall(state.team || fresh)) };
    books.set(row.identity_id, book);
    return book;
  }
  // Rounds somebody walked away from are lost for him, but nobody was beaten in them. The machine team's
  // share of rounds won is told without them, or it would go up with everybody who only looks in (`walked`).
  const keyOf = (row) => crypto.createHash("sha256").update(`board|${row.identity_id}`).digest("hex").slice(0, 12); // tells two lines apart that look the same; says nothing about who it is
  const tagOf = (row) => (row.nickname && table().twins.has(row.nickname) ? nameFor(null, row.identity_id).slice(-4) : null); // two people picked the same nickname: the number of the default name beside it
  const face = (row) => { const { spread, proof, onSame, ledger } = row.book || bookOf(row); return { key: keyOf(row), name: isMachine(row) ? "机器队" : nameFor(row.nickname, row.identity_id), tag: tagOf(row), machine: isMachine(row), points: pointsOf(row.skill), onSame, spread, proof, answered: Number(row.answered), won: Number(row.won), drawn: Number(row.drawn), lost: Number(row.lost), resigned: Number(row.resigned), walked: isMachine(row) ? Number(db.prepare("SELECT COALESCE(SUM(resigned), 0) AS n FROM arena_players WHERE number > 0").get().n) : 0, ledger }; };

  const firm = (row) => Number(row.answered) >= FEW; // has a place on the overall board
  // What a board lists: the first TOP who have a place and, between them, those who have answered too
  // few for one. Of these at most FAINT, whoever has answered most first: passers-by may be many, and
  // they must not bury the others.
  function listOf(rows, placed, answered) {
    const last = rows.filter(placed)[TOP - 1], near = last ? rows.slice(0, rows.indexOf(last) + 1) : rows;
    const faint = new Set(near.filter((x) => !placed(x)).sort((a, b) => answered(b) - answered(a)).slice(0, FAINT));
    return near.filter((x) => placed(x) || faint.has(x));
  }

  // Everybody who may be shown, best first, one entry per person. Rebuilt every few seconds
  // at most; a player's own row is always read fresh.
  function table() {
    if (cache && Date.now() - cache.at < cacheMs) return cache;
    const rows = db.prepare(`SELECT ${WITHOUT}, ${EXCLUDED} FROM arena_players p WHERE p.answered > 0 AND p.number > 0`).all();
    const flagged = new Map(), main = new Map();
    for (const row of rows) if (isHidden(row)) flagged.set(row.person, Math.min(row.number, flagged.get(row.person) ?? Infinity));
    const off = (row) => isHidden(row) || (row.review !== "clear" && row.number > (flagged.get(row.person) ?? Infinity));
    const open = rows.filter((row) => !off(row));
    for (const row of open) { const best = main.get(row.person); if (!best || row.answered > best.answered || (row.answered === best.answered && row.number < best.number)) main.set(row.person, row); }
    const shown = open.filter((row) => main.get(row.person) === row).sort((a, b) => b.skill - a.skill || b.answered - a.answered || a.number - b.number);
    for (const row of shown) row.book = bookOf(row); // everything told about somebody on the list is from one and the same moment
    const placed = shown.filter(firm);
    const named = new Set(), twins = new Set();
    for (const { nickname } of shown) if (nickname) (named.has(nickname) ? twins : named).add(nickname);
    cache = { at: Date.now(), off, main, shown, placed, list: listOf(shown, firm, (row) => row.answered), twins, points: placed.map((row) => pointsOf(row.skill)), seats: new Map(placed.map((row, i) => [row.person, i])), marks: new Map(rows.map((row) => [row.identity_id, markOf(row)])), judged: shown.filter((row) => row.beaten && row.book.ledger.better === "you") }; // `judged`: whom the account names as better than the machine team
    return cache;
  }
  // How many in a list of points, best first, have more than so many.
  function moreThan(list, points) {
    let low = 0, high = list.length;
    while (low < high) { const middle = (low + high) >> 1; if (list[middle] > points) low = middle + 1; else high = middle; }
    return low;
  }

  // The place somebody has among those who have one, with so many points, the points of whoever is next
  // above, and those of the first of all (`best`; null for whoever is first himself). The same
  // points are the same place, on the list and in the player's own line.
  function placeOf(points, person) {
    const { points: list, seats } = table(), above = moreThan(list, points), own = seats.get(person), mine = own !== undefined && own < above, n = above - (mine ? 1 : 0); // his own entry is not above him, whatever it had a few seconds ago
    return { rank: n + 1, next: n ? list[mine && own === above - 1 ? above - 2 : above - 1] : null, best: n ? list[mine && own === 0 ? 1 : 0] : null };
  }
  // ----- one board for each kind of question ---------------------------------------------
  // The same people, one entry per person, ranked by their answers to questions of this kind alone,
  // wherever they met them (a mixed round counts too). What somebody does in other kinds does not
  // enter. Riichi and open hands are weighed at a fixed rate, so whom somebody chooses to read does
  // not lift him either (`alone` in arena-core.js). One round of the kind puts somebody on its
  // board: ten answers of his own, at least four of each where there are both; fewer say too little.
  // A place there takes twenty, at least eight of each: until then he is listed without a number (`few`).
  // Among those who are on it, few answers pull the points to the middle.
  // How many he has answered and how many were right is told as it was played, here as on the
  // other pages: a question taken out later moves no points, but stays in those two.
  function ranked(mode) {
    const all = table(), at = all.modes ||= {};
    return at[mode] ||= all.shown.filter((row) => row.book.boards[mode]).map((row) => ({ row, ...row.book.boards[mode] })).sort((a, b) => b.points - a.points || b.told.n - a.told.n || a.row.number - b.row.number);
  }
  // The champion stands at the head of these boards as well. The machine team has no points here either
  // (see the top of this file), so what is told is what really came of the same questions: of those on
  // which the two sides did not get the same, the share on which it got more (for most kinds that is one
  // side right and the other wrong; picking several tiles is marked in parts), and how much each side got.
  // Added up once, and from then on answer by answer: never older than the player's own line beside it.
  let sums = null;
  const enough = (x) => ({ n: 0, people: 0, team: 0, won: 0, lost: 0, ...x });
  const counted = () => (sums ||= Object.fromEntries(db.prepare("SELECT a.mode, COUNT(*) AS n, SUM(a.points) AS people, SUM(a.machine_points) AS team, SUM(a.machine_points > a.points) AS won, SUM(a.machine_points < a.points) AS lost FROM arena_answers a JOIN arena_rounds r ON r.id = a.round_id WHERE a.swapped = 0 AND a.forfeited = 0 AND r.gain IS NOT NULL GROUP BY a.mode").all()
    .map(({ mode, ...x }) => [mode, Object.fromEntries(Object.entries(x).map(([key, value]) => [key, Number(value)]))])));
  function heard({ mode, points, machine }) { // one more answer, already in the database
    if (!sums) return;
    const x = sums[mode] = enough(sums[mode]);
    x.n += 1; x.people += points; x.team += machine; x.won += machine > points; x.lost += machine < points;
  }
  function guardIn(mode) {
    const { n, people, team, won, lost } = enough(counted()[mode]), full = fullOf(mode), share = (x, y) => (y ? Math.round((1000 * x) / y) / 1000 : null);
    return { n, got: share(team, n * full), people: share(people, n * full), won, lost, rate: share(won, won + lost) };
  }
  const placeIn = (mode, points, person) => ranked(mode).filter((x) => !x.told.few && x.row.person !== person && x.points > points).length + 1; // the same points are the same place

  function modeBoard(identityId, mode) {
    fresher(identityId);
    const list = ranked(mode), mine = list.find((x) => x.row.identity_id === identityId);
    const boss = table().judged[0], held = boss && list.find((x) => x.row.identity_id === boss.identity_id), own = rowOf(identityId), kindOf = (state) => ladder.byMode(state).find((x) => x.mode === mode);
    const show = (x) => ({ rank: x.told.few ? null : placeIn(mode, x.points, x.row.person), name: nameFor(x.row.nickname, x.row.identity_id), tag: tagOf(x.row), you: x === mine, boss: Boolean(boss) && boss.identity_id === x.row.identity_id, points: x.points, ...x.told });
    const { alone, answered, sides, need } = kindOf(own ? JSON.parse(own.state) : fresh); // whoever is not on it yet sees where he stands and what is missing
    // Who the champion is, and where he stands on this very board: he may be far down, or not on it at all.
    const champion = { machine: !boss, name: boss ? nameFor(boss.nickname, boss.identity_id) : "机器队", you: Boolean(boss) && boss.identity_id === identityId, place: held ? show(held) : null };
    return { mode, guard: guardIn(mode), champion, players: list.length, placed: list.filter((x) => !x.told.few).length, top: listOf(list, (x) => !x.told.few, (x) => x.told.n).map(show), me: mine ? show(mine) : null, own: { points: answered ? alone : null, sides, need } };
  }

  // A reading without scoring: the rounds of this reading alone (one kind of question of it or several,
  // `modes`) that were played to the end, won and lost against the machine team, best share won first.
  // One round is mostly luck, so whoever has played fewer than FIGHTS of them comes after the others.
  // How many of its questions somebody has answered and how many were right includes those he met in
  // mixed rounds.
  function fightBoard(identityId, theme) {
    const kinds = Object.values(THEMES[theme]), marks = kinds.map(() => "?").join(", ");
    const people = db.prepare(`SELECT p.*, ${EXCLUDED} FROM arena_players p WHERE p.number > 0`).all(), { off } = table(), mine = people.find((row) => row.identity_id === identityId);
    const fought = new Map();
    for (const x of db.prepare(`SELECT identity_id, modes, SUM(result = 'win') AS won, SUM(result = 'draw') AS drawn, SUM(result IN ('loss', 'resigned')) AS lost FROM arena_rounds WHERE (mode IN (${marks}) OR modes <> '') AND result IS NOT NULL AND gain IS NOT NULL GROUP BY identity_id, modes`).all(...kinds)) {
      if (x.modes && !x.modes.split(",").every((mode) => kinds.includes(mode))) continue;
      const sum = fought.get(x.identity_id) || { won: 0, drawn: 0, lost: 0 };
      for (const key of Object.keys(sum)) sum[key] += Number(x[key]);
      fought.set(x.identity_id, sum);
    }
    const said = new Map(db.prepare(`SELECT a.identity_id, COUNT(*) AS n, SUM(a.points) AS got, SUM(a.machine_points) AS theirs FROM arena_answers a JOIN arena_rounds r ON r.id = a.round_id WHERE a.mode IN (${marks}) AND a.swapped = 0 AND a.forfeited = 0 AND r.gain IS NOT NULL GROUP BY a.identity_id`).all(...kinds).map((x) => [x.identity_id, x]));
    const share = (x, y) => (y ? Math.round((1000 * x) / y) / 1000 : null);
    const tell = (rows) => {
      const sum = { won: 0, drawn: 0, lost: 0, n: 0, got: 0, theirs: 0 };
      for (const { identity_id: who } of rows) for (const x of [fought.get(who), said.get(who)]) if (x) for (const key of Object.keys(sum)) sum[key] += Number(x[key] || 0);
      const rounds = sum.won + sum.drawn + sum.lost;
      return { won: sum.won, drawn: sum.drawn, lost: sum.lost, rounds, rate: share(sum.won, rounds), n: sum.n, got: share(sum.got, sum.n), theirs: share(sum.theirs, sum.n) };
    };
    const main = new Map(); // one entry per person: the account that has fought most of these rounds
    for (const row of people) { const x = tell([row]), best = main.get(row.person); if (x.rounds && !off(row) && (!best || x.rounds > best.x.rounds)) main.set(row.person, { row, x }); }
    const list = [...main.values()].sort((a, b) => (b.x.rounds >= FIGHTS) - (a.x.rounds >= FIGHTS) || b.x.rate - a.x.rate || b.x.rounds - a.x.rounds || a.row.number - b.row.number);
    const show = ({ row, x }) => ({ name: nameFor(row.nickname, row.identity_id), you: row.identity_id === identityId, few: x.rounds < FIGHTS, ...x });
    const own = list.find((x) => x.row.identity_id === identityId);
    return { mode: theme, fights: FIGHTS, players: list.length, all: tell(people), top: list.slice(0, TOP).map(show), me: own ? show(own) : null, own: tell(mine ? [mine] : []) };
  }

  // A player's points in every kind, with his place on each of those boards.
  function modesOf(identityId) {
    fresher(identityId);
    const row = rowOf(identityId), listed = row && table().shown.some((x) => x.identity_id === identityId);
    const state = row ? JSON.parse(row.state) : fresh;
    return ladder.byMode(state).map((x) => { const list = ranked(x.mode), on = listed && list.some((y) => y.row.identity_id === identityId); return { ...x, listed: on, rank: on && !x.few ? placeIn(x.mode, x.alone, row.person) : null, players: list.length, placed: list.filter((y) => !y.told.few).length }; });
  }

  // Whoever has just answered wants to see it: the list is built again if it still has his old points.
  function fresher(identityId) {
    const own = rowOf(identityId);
    if (own && own.answered && table().marks.get(identityId) !== markOf(own)) cache = null;
  }
  const isOff = (row) => Boolean(table().off(row)); // off the board, by itself or through another account of the same person

  function standingOf(identityId) {
    const row = db.prepare(`SELECT p.*, ${EXCLUDED} FROM arena_players p WHERE p.identity_id = ?`).get(identityId);
    const team = rowOf(MACHINE), { shown, placed, main, off, judged } = table(), boss = judged[0] || team;
    const nickname = row ? row.nickname : db.prepare("SELECT nickname FROM identities WHERE id = ?").get(identityId)?.nickname;
    const common = {
      players: shown.length, placed: placed.length, beaten: judged.length, // how many people are on the board, how many of them have a place, and how many are better than the machine team
      machine: face(team), // no place of its own
      champion: { name: face(boss).name, machine: isMachine(boss), points: isMachine(boss) ? null : pointsOf(boss.skill), you: boss.identity_id === identityId },
    };
    if (!row || !row.answered) {
      const state = row ? JSON.parse(row.state) : ladder.fresh(); // whoever has only passed so far has moved already; whoever has only met kinds without scoring has rounds
      return { ...common, player: { name: nameFor(nickname, identityId), points: pointsOf(ladder.overall(state)), spread: ladder.spread(state), proof: ladder.proof(state), answered: 0, won: Number(row?.won || 0), drawn: Number(row?.drawn || 0), lost: Number(row?.lost || 0), resigned: Number(row?.resigned || 0), ledger: ledgerView(row ? JSON.parse(row.ledger) : newLedger()), rank: null, next: null, best: null, why: "fresh", byMode: ladder.byMode(state) } };
    }
    const best = main.get(row.person);
    const why = off(row) ? "review" : best && best.identity_id !== identityId ? "other" : firm(row) ? null : "few"; // few: on the board, without a place
    const { rank, next, best: first } = why ? { rank: null, next: null, best: null } : placeOf(pointsOf(row.skill), row.person);
    if (rank) common.placed = Math.max(common.placed, rank); // the list may be a few seconds old
    return { ...common, player: { ...face(row), byMode: ladder.byMode(JSON.parse(row.state)), rank, next, best: first, why, more: why === "few" ? FEW - Number(row.answered) : 0 /* so many answers to go until he has a place */ } };
  }

  // What one settled question did, for the player to see at once.
  function step(identityId, { gain, split = null, pointsBefore, expected, machineGain, own = null }) {
    const { player, players, placed, machine } = standingOf(identityId);
    return { gain, split, own, points: player.points, rank: player.rank, more: player.more || 0, next: player.next, best: player.best, players, placed, moved: player.rank && player.answered > FEW /* with the answer that brings the place there is none to come from */ ? placeOf(pointsBefore, rowOf(identityId).person).rank - player.rank : 0, ledger: player.ledger, machinePoints: machine.points, machineGain, expected };
  }

  function board(identityId) {
    fresher(identityId);
    const { list, judged } = table(), top = list.map((row) => ({ ...face(row), rank: firm(row) ? placeOf(pointsOf(row.skill), row.person).rank : null, you: row.identity_id === identityId, boss: row === judged[0] }));
    return { top, ...standingOf(identityId) };
  }

  // ----- a player's own history ----------------------------------------------------------

  // How the player and the machine team have done in each mode, over all finished rounds.
  function totals(identityId) {
    const rows = db.prepare(`
      SELECT a.mode, SUM(1 - a.swapped) AS answered, SUM(a.points) AS points, SUM(CASE WHEN a.machine_dropped = 0 THEN a.machine_points ELSE 0 END) AS machine
      FROM arena_answers a JOIN arena_rounds r ON r.id = a.round_id
      WHERE r.result IS NOT NULL AND r.gain IS NOT NULL AND a.forfeited = 0 AND a.identity_id = ? GROUP BY a.mode
    `).all(identityId);
    return Object.fromEntries(rows.filter((row) => modes.includes(row.mode)).map((row) => [row.mode, { answered: Number(row.answered), points: Number(row.points), machine: Number(row.machine) }]));
  }

  // Where a player beat the machine team: question by question where both answered, and
  // round by round.
  function record(identityId) {
    const places = db.prepare(`
      SELECT a.mode, a.sit, a.room, COUNT(*) AS n, SUM(a.points) AS mine, SUM(a.machine_points) AS machine, SUM(a.points > a.machine_points) AS better, SUM(a.points < a.machine_points) AS worse
      FROM arena_answers a JOIN arena_rounds r ON r.id = a.round_id
      WHERE a.identity_id = ? AND r.result IS NOT NULL AND r.gain IS NOT NULL AND a.swapped = 0 AND a.machine_dropped = 0 AND a.forfeited = 0
      GROUP BY a.mode, a.sit, a.room
    `).all(identityId).map((row) => ({ mode: row.mode, sit: row.sit, room: row.room, n: Number(row.n), mine: Number(row.mine), machine: Number(row.machine), better: Number(row.better), worse: Number(row.worse) }));
    const rounds = db.prepare(`
      SELECT id, mode, modes, sits, rooms, size, gain, result, late, points, machine_points, started_at, completed_at,
             (SELECT COUNT(*) FROM arena_answers a WHERE a.round_id = r.id AND a.swapped = 0 AND a.forfeited = 0) AS answered, (SELECT COUNT(*) FROM arena_answers a WHERE a.round_id = r.id AND a.forfeited = 0) AS closed
      FROM arena_rounds r WHERE identity_id = ? AND gain IS NOT NULL AND result IS NOT NULL ORDER BY completed_at DESC, started_at DESC LIMIT ?
    `).all(identityId, LISTED).map((row) => ({
      id: row.id, mode: row.mode, modes: row.modes ? row.modes.split(",") : null, sits: row.sits.split(","), rooms: row.rooms.split(","), size: Number(row.size), answered: Number(row.answered), closed: Number(row.closed) /* answered or passed: what there is to look at */, gain: Number(row.gain), result: row.result, late: Boolean(row.late),
      mine: Number(row.points), machine: Number(row.machine_points), startedAt: row.started_at, endedAt: row.completed_at,
    }));
    const live = db.prepare("SELECT gain FROM arena_rounds WHERE identity_id = ? AND status = 'active'").get(identityId); // already in the points, not yet in the list
    const standing = standingOf(identityId);
    return { ...standing, player: { ...standing.player, byMode: modesOf(identityId) }, places: places.filter((row) => modes.includes(row.mode) || row.mode === "steps"), rounds, // steps: a three-way question that is not asked any more; its answers belong to ready
      listed: LISTED, pending: live ? Number(live.gain) : 0 };
  }

  // Every kind of question over everybody: how many answers, how much people got and how much the machine team did.
  const kinds = () => modes.filter((mode) => mode !== "mix").map((mode) => ({ mode, ...guardIn(mode) }));

  const isPlayer = (identityId) => Boolean(rowOf(identityId));
  const refresh = () => { cache = null; sums = null; books.clear(); }; // somebody was renamed, taken off or put back, or everything was worked out again

  const weights = Object.fromEntries(ladder.byMode(fresh).map((x) => [x.mode, x.weight])); // how much of the points each kind of round is

  return { join, isPlayer, isOff, refresh, kinds, replay, settle, aside, unmoved, tally, heard, step, standingOf, board, modeBoard, fightBoard, modesOf, record, totals, weights };
}

module.exports = { TOP, createArenaBoard };
