/* 读牌擂台的规则：计分、天梯分、pass、抽题、封条。服务器和网页用同一份。 */
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make();
  else root.ArenaCore = make();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var FULL = 10, WRONG = 3, FILL = ["single", "multi"], GRID = ["single", "multi", "heldfill"];
  var TILES = "mpsz".split("").reduce(function (list, suit) { return list.concat([1, 2, 3, 4, 5, 6, 7, 8, 9].slice(0, suit === "z" ? 7 : 9).map(function (n) { return n + suit; })); }, []);
  /* 荣和收得到的点数，合法的全在这里：子家 4 份、亲家 6 份，一翻 30 符到 110 符、二翻起有 25 符，满贯到两倍役满。打点的填空，每个点数的机会照这张表存。
     它不拿来拦人：填什么都收，表里没有的数照样判错。不知道有哪些点数，本来就该错 */
  var PRICES = (function () {
    var all = {};
    [4, 6].forEach(function (parts) {
      [1, 2, 3, 4].forEach(function (han) { [25, 30, 40, 50, 60, 70, 80, 90, 100, 110].forEach(function (fu) { if (fu > 25 || han > 1) all[100 * Math.ceil(parts * Math.min(2000, fu * Math.pow(2, 2 + han)) / 100)] = true; }); });
      [3000, 4000, 6000, 8000, 16000].forEach(function (unit) { all[parts * unit] = true; });
    });
    return Object.keys(all).sort(function (a, b) { return a - b; });
  })();
  /* 直接填点数的题：没有现成的选项 */
  function onDial(mode) { return mode === "valuefill"; }

  /* 一点读：满分 10。铳牌选中几成得几成，每选错一张扣 3 分，扣到 0 为止；一张没中就是 0 分 */
  function fillScore(hit, picked, real) { return hit ? Math.max(0, Math.round(FULL * hit / real) - WRONG * (picked - hit)) : 0; }
  function hits(answer, right) { return answer.filter(function (tile) { return right.indexOf(tile) >= 0; }).length; }
  /* 别的玩法都是一题一分。对的可以不止一个（单项填空有几张铳牌，手役有几个役），选一个，是其中之一就算对 */
  function pointsFor(question, truth, answer) {
    if (question.mode === "multi") return fillScore(hits(answer, truth.right), answer.length, truth.right.length);
    return (Array.isArray(truth.right) ? truth.right.indexOf(answer) >= 0 : answer === truth.right) ? 1 : 0;
  }
  /* 从三十四种牌里选的题 */
  function onGrid(mode) { return GRID.indexOf(mode) >= 0; }
  /* 对的可以不止一个的题：几个选项的机会各看各的，加起来不是 100% */
  function several(question) { return onGrid(question.mode) || (question.mode === "yaku" && question.options.length > 4); }

  /* 一题满分几分：一点读 10 分，别的 1 分。答题记录里存的都是这个分 */
  function fullOf(mode) { return mode === "multi" ? FULL : 1; }
  /* 放进一轮的比分里算几分：单打一点读的一轮照 10 分制；综合里每题满分都是 1 分，一点读得了几成就是零点几分 */
  function worthIn(roundMode, mode, points) { return roundMode === "multi" ? points : points / fullOf(mode); }

  /* 能选的答案，按固定的顺序。填空三十四种牌都能选：现物、四枚都看得见的也不拦、不提醒，看不出来本身就是水平 */
  function openOf(question) { return onGrid(question.mode) ? TILES : question.options || PRICES; }
  function normalizeAnswer(question, raw) {
    var open = openOf(question);
    if (onDial(question.mode)) {
      if (!/^(0|[1-9][0-9]{0,2}00)$/.test(String(raw))) throw new Error("请先填点数。");
      return String(raw);
    }
    if (question.mode !== "multi") {
      var value = String(raw || "");
      if (open.indexOf(value) < 0) throw new Error("请先选一个答案。");
      return value;
    }
    if (!Array.isArray(raw) || !raw.length) throw new Error("请至少选一张牌。");
    var picked = raw.map(String);
    if (picked.some(function (tile, i) { return picked.indexOf(tile) !== i; })) throw new Error("同一张牌不能选两次。");
    if (picked.some(function (tile) { return open.indexOf(tile) < 0; })) throw new Error("这张牌不能选。");
    return TILES.filter(function (tile) { return picked.indexOf(tile) >= 0; });
  }
  /* 这一选好不好：照场上的线索，平均能得几成，不管这次中没中。k.p 是每个选项的机会，和 openOf 一一对应；一点读是每一组待牌的机会 */
  function chanceOf(question, k, answer) {
    if (question.mode === "multi") return k.p.reduce(function (sum, x) { return sum + x[1] * fillScore(hits(answer, x[0]), answer.length, x[0].length) / FULL; }, 0);
    return k.p[openOf(question).indexOf(answer)] || 0; /* 点数表里没有的数，机会是 0 */
  }
  /* 每个选项各有几成机会，从高到低排成一张榜，答完以后给看。选项多的只排前十名（TOP）；keep 里的（您选的、机器队选的、真正的铳牌）掉在十名以外，也补在后面，写着是第几名。
     list 一行是 [选项, 机会, 第几名, 写成百分之几]。写出来一样的，名次也一样；机会是 0 的（现物、四枚都看得见的）没有名次，记成 0。more 是有机会、可是没列出来的还有几种。
     一点读存的是“他听的是哪一组”的机会，没有每张牌的。把含这张牌的各组加起来会报低：少见的听牌不在那些组里。所以按真实结果校过：对数几率上的一条折线，在 BEND 几处拐弯，立直、副露各一条（EACH）。
     题可以自己带一份（k.each），就用它自己的 */
  var TOP = 10, BEND = [-5, -4, -3, -2], EACH = { riichi: [4.284, 1.499, -1.164, -0.071, 0.472, 0.118], open: [2.132, 1.241, -0.427, -0.071, -0.044, 0.134] };
  function eachOf(question, k) {
    if (question.mode !== "multi") return k.p;
    /* 带 k.whole 的一点读：他听的是哪几张，配得出来的结果全在 k.p 里，加起来正好十成。每张牌的机会就是含它的那几种加起来，和选几张平均得几分是同一份账，不用再校 */
    if (k.whole) return TILES.map(function (tile) { return k.p.reduce(function (sum, x) { return sum + (x[0].indexOf(tile) >= 0 ? x[1] : 0); }, 0); });
    var line = k.each || EACH[question.sit];
    return TILES.map(function (tile) {
      if (k.safe && k.safe.indexOf(tile) >= 0) return 0;
      var p = between(k.p.reduce(function (sum, x) { return sum + (x[0].indexOf(tile) >= 0 ? x[1] : 0); }, 0), 0.0015, 0.999), z = Math.log(p / (1 - p));
      return 1 / (1 + Math.exp(-BEND.reduce(function (sum, at, i) { return sum + line[i + 2] * Math.max(0, z - at); }, line[0] + line[1] * z)));
    });
  }
  /* 送给网页的机会，不到 1% 的多留一位：真的是 0 才是 0，再小也至少写成万分之一。舍成 0 的话，网页就把“很少见”说成“不可能”了 */
  function fine(p) { var unit = p >= 0.01 ? 1000 : 10000; return p > 0 ? Math.max(1, Math.round(unit * p)) / unit : 0; }
  /* 答完以后说的：这样选平均有几成机会、最好的有几成，两个数是写给人看的。是不是最好的（top）、是不是和最好的一样大（even）、是不是一点机会都没有（none），照原来的数判，不看舍入以后的 */
  function oddsOf(k, value) { var out = { mine: fine(value), best: fine(k.high), top: value >= k.high - 1e-9, none: !(value > 0) }; if (Math.abs(value - k.high) < 1e-9) out.even = true; if (k.whole) out.whole = true; return out; }
  /* 给人看的百分数。四选一、谁听牌了、听没听牌恰好有一个是对的，几个数加起来正好 100：先都舍去零头，差的几个 1 给零头最大的。
     填空可以有好几张铳牌，各看各的，四舍五入。机会不到 1% 的不写数（null），真的不可能才是 0 */
  function percentsOf(question, p) {
    var list = p.map(function (x) { return Math.round(100 * x); }), all = p.reduce(function (sum, x) { return sum + x; }, 0);
    if (!several(question) && Math.abs(all - 1) < 0.01) {
      list = p.map(function (x) { return Math.floor(100 * x / all + 1e-9); });
      p.map(function (x, i) { return i; }).sort(function (a, b) { return (100 * p[b] / all - list[b]) - (100 * p[a] / all - list[a]) || p[b] - p[a] || a - b; }).slice(0, 100 - list.reduce(function (sum, x) { return sum + x; }, 0)).forEach(function (i) { list[i] += 1; });
    }
    return list.map(function (n, i) { return p[i] <= 0 ? 0 : p[i] < 0.01 ? null : n; });
  }
  function chancesOf(question, k, keep) {
    var open = openOf(question), p = eachOf(question, k), said = percentsOf(question, p), more = 0;
    function size(i) { return said[i] === null ? 0.5 : said[i]; }
    var list = open.map(function (code, i) { return { code: code, p: p[i], i: i }; }).sort(function (a, b) { return b.p - a.p || a.i - b.i; }).filter(function (x, i) {
      x.rank = x.p > 0 ? 1 + said.filter(function (_, j) { return size(j) > size(x.i); }).length : 0;
      var shown = open.length <= TOP || (x.p > 0 && i < TOP) || keep.indexOf(x.code) >= 0;
      if (!shown && x.p > 0) more += 1;
      return shown;
    });
    /* 自己填的数不在表里的，也列出来，机会是 0 */
    var out = { list: list.map(function (x) { return [x.code, fine(x.p), x.rank, said[x.i]]; }).concat(keep.filter(function (code, i) { return open.indexOf(code) < 0 && keep.indexOf(code) === i; }).map(function (code) { return [code, 0, 0, 0]; })), more: more };
    /* 照牌理不可能的有哪几个。第二代机器队起，出题的时候把他的手牌一副一副配过，配不出来的正好是 0 */
    if (k.by >= 2) out.none = open.filter(function (_, i) { return p[i] === 0; });
    return out;
  }

  /* 题库里一题分三份：q 是看得见的，a 是开牌以后给看的，k 只留在服务器（机器队的把握） */
  function machineAnswer(item) { return item.a.machine; }

  /* 封条：每题一片叶子，由四样东西算成：题面的指纹、机器的答案、机器在这一轮里有多没把握（0 是最没把握的）、这一题的盐。
     盐由服务器给每一轮现取的 32 字节随机数派生，每题一份，打完才公开，所以没法拿可能的答案去逐个试，也没法提前算好一张表来查。
     整轮的叶子再合成一条。打完公开答过和 pass 掉的题，没用到的备用题只给叶子。 */
  function leaf(sha, print, answer, rank, grain) { return sha(JSON.stringify([print, answer, rank, grain])); }
  function sealOf(sha, leaves) { return sha(leaves.join("|")); }

  /* pass：开局每 10 题送 1 次，10、20、50 题的一轮是 1、2、5 次；以后每答对一题多 1 次，攒着用。一点读要得到一半。
     rows 从早到晚，每行有这一题的玩法 mode，drawn 是这一轮备好的题数，size 是要答的题数，备用题不够的时候会少几次。
     pass 掉的题，积分和总账都按自己水平打折算：起先七成（LADDER.PASS），以后看这种玩法自己答了几题、pass 了几题，pass 得越多折得越狠（levels）。
     拿不准的偶尔 pass 不吃亏；把一整类短板都 pass 掉，藏不住。 */
  function passesFor(size) { return Math.floor(size / 10); }
  function sparesFor(size) { return passesFor(size) + size - 1; }
  function earnsPass(mode, points) { return points >= (mode === "multi" ? FULL / 2 : 1); }
  function passesLeft(rows, drawn, size) {
    var used = 0, won = 0;
    rows.forEach(function (row) { if (row.swapped) used += 1; else if (earnsPass(row.mode, row.points)) won += 1; });
    return Math.min(passesFor(size) + won, drawn - size) - used;
  }
  /* 这一轮选得怎么样，不看中没中：您选的这些，平均该得几分；每题都选机会最大的，该得几分；got 是这些题真得了几分。机器队没 pass 的那些，平均该得几分。
     只看算积分的玩法，n 是答了几题；一题都没有的，是 null。rows 是您答的，items 是对应的题；parts 是分玩法看：答了几题，选得有最好的几成好 */
  function fairOf(rows, items, full) {
    var sum = { n: 0, got: 0, mine: 0, best: 0, machine: 0 }, by = {};
    rows.forEach(function (row, i) {
      var k = items[i].k, mode = items[i].q.mode, part;
      if (!scored(mode)) return;
      part = by[mode] = by[mode] || { mode: mode, n: 0, mine: 0, best: 0 };
      if (!row.swapped) { sum.n += 1; sum.got += full * row.points / fullOf(mode); sum.mine += full * row.chance; sum.best += full * k.high; part.n += 1; part.mine += row.chance; part.best += k.high; }
      if (!row.dropped) sum.machine += full * k.high;
    });
    if (!Object.keys(by).length) return null;
    Object.keys(sum).forEach(function (key) { sum[key] = Math.round(10 * sum[key]) / 10; });
    sum.parts = KINDS.map(modeOf).filter(function (mode, i, list) { return list.indexOf(mode) === i && by[mode] && by[mode].n; }).map(function (mode) { return { mode: mode, n: by[mode].n, share: Math.min(100, Math.round(100 * by[mode].mine / by[mode].best)) }; });
    return sum;
  }
  /* 选了哪几张不可能铳的：现物，或者四枚都看得见了 */
  function deadOf(k, answer) { return k.safe ? [].concat(answer).filter(function (tile) { return k.safe.indexOf(tile) >= 0; }) : []; }
  /* 选得好不好，一个字说清楚：best 是机会最大的（差不到半成也算），good 是差得不多，poor 是机会小得多 */
  function gradeOf(k, value) { return value >= 0.95 * k.high ? "best" : value >= 0.6 * k.high ? "good" : "poor"; }
  /* 积分，一题一结算。人人从 1500 分起步，机器队也是。人和机器队用同一条公式：同样的题、同样的答案，得同样的分；谁答错都一样少拿。
     一题先看有多少可读的：low 是只看筋、壁、枚数的人平均能得几成（别的玩法是只会基本功的人），high 是机会最大的那个答案有几成。标准杆（par）放在两头的正中间；
     猜立直家的铳牌，只看筋壁枚数已经拿到大半，标准杆就放在 low。机会最大的答案比标准杆高多少，是这一题的满分（full）。每题记两份：
     一、判断：选得好不好。选了机会最大的，或者答对了，拿满；选了别的又没中，照少了的机会扣，最多扣五倍满分（WORST）。答对的没有扣，答错的就多扣一点找回来，平均下来正好等于少了的机会。
        一点读会只对一部分：得了几成，就少扣几成，全中的不扣。所以不管怎么选，平均加的分只看平均得的分；选得不比别人差、得分也不比别人少的，加得一定不比他少；多选一张明知不会铳的牌，只会少得。
        不能写成“只要得了分就拿满”：平均得分低、可是容易蹭到一两分的选法，平均反而加得多。代价是选得差、碰巧比机器队多得一两分的，照样要扣，这两样不能同时成立。
        每个选项的机会由机器队来算。这几个数要校准过：说六成的，真的要中六成。
     二、实绩：真得了几成，减标准杆。只看真中没中，不管机会是谁算的。
     合起来的时候，实绩占的比例随题数涨（partOf）：20 题一成，100 题近三成，300 题一半，1000 题近八成。只看实绩，手气太重，20 题里随便两个人只有 62% 能排对先后；看判断有八成。
     题数多了反过来：判断是机器队算的，它没看出来的东西，只有实绩知道。所以越往后，真中了多少越说了算；机器队也一样，光选得“对”、真的中不了，分照样往下掉。
     每种玩法得的分除以满分，是这种玩法的水平：标准杆是 0，每题都拿满是 1。十二种题按综合里的题数占份（SHARE）合成总水平，换成分是 1500 + 1000 × 水平；1500 以下越往下越缓，不会掉到底。
     题少的时候先往 0 靠（WHOLE、PART，都按题数算），打得越多靠得越少。哪种玩法打得少、没打过，就照别的玩法的水平打三折来估（BORROW），所以挑玩法占不到便宜：只打一种，每题都选得最好也只到 1900 分上下。
     全是加起来再除，所以答题的先后不影响结果。这几个数是拿模拟的选手量着定的 */
  /* 一共十二种题，都算积分（ready 是差几步听牌；只有两个选项的旧题，只问听没听）。以后再加玩法，评分没有做好以前先放在 NEW 里：答对答错、一轮的胜负照记，
     积分、总账、选得好不好一概不动；作答都存着。评分做好了，挪进 SCORED、写好它的 SHARE 和 FULL（分立直副露的还有 SIDE），服务器启动时会从头补算 */
  var SCORED = ["four", "single", "multi", "who", "ready", "yaku", "flush", "held", "heldfill", "wall", "value", "valuefill"], NEW = [], ALL = SCORED.concat(NEW);
  var KINDS = ["four|riichi", "four|open", "single|riichi", "single|open", "multi|riichi", "multi|open", "who|open", "ready|open", "yaku|open", "flush|open", "held|riichi", "held|open", "heldfill|open", "wall|riichi", "wall|open", "value|open", "valuefill|open"];
  function scored(mode) { return SCORED.indexOf(mode) >= 0; }
  /* 玩法是读什么，题型是怎么答，两样分开选，每一格是一种题。题的代号（mode）从来不变，旧的作答照样认得。
     玩法：waits 读铳牌，tenpai 读听牌，yakus 读手役，hands 读手牌，left 读山存量，price 读打点。题型：pick 四选一，one 单项填空，some 一点读，judge 判断题 */
  var FORMS = ["pick", "one", "some", "judge"], THEMES = {
    waits: { pick: "four", one: "single", some: "multi" }, tenpai: { pick: "ready", judge: "who" }, yakus: { one: "yaku", judge: "flush" },
    hands: { pick: "held", one: "heldfill" }, left: { pick: "wall" }, price: { pick: "value", one: "valuefill" },
  };
  /* 一种题在哪一格。steps 是不再出的三选一，归在差几步听牌里 */
  function cellOf(mode) {
    var found = { theme: "tenpai", form: "pick" };
    Object.keys(THEMES).forEach(function (theme) { FORMS.forEach(function (form) { if (THEMES[theme][form] === mode) found = { theme: theme, form: form }; }); });
    return found;
  }
  /* 选了玩法和题型，是哪几种题。theme 是 mix 就是全部玩法 */
  function modesIn(theme, forms) { return ALL.filter(function (mode) { var x = cellOf(mode); return (theme === "mix" || x.theme === theme) && forms.indexOf(x.form) >= 0; }); }
  /* 这几种题是不是同一个玩法：是，说是哪个；不是，就是综合 */
  function themeOf(modes) { return modes.map(function (mode) { return cellOf(mode).theme; }).reduce(function (a, b) { return a === b ? a : "mix"; }); }
  /* 综合每 20 题转一圈，十二种题都碰得到：读铳牌的四选一、单项填空各 4，一点读 2；读手役的单项填空 2；别的八种各 1。一种题在总分里占多少（SHARE），就是一圈里占几题。
     分立直、副露的，两样各一半；WHOLE 里的不分，合成一份。没写的一圈出 1 题。只勾了几种题的，照同样的份量在这几种里转 */
  var TURN = { four: 2, single: 2, multi: 2, yaku: 2 }, WHOLE = ["multi", "held", "wall"];
  /* RULES：公式、或者存在数据库里的格式一改就加一，服务器启动时照所有作答整个重算一遍 */
  var LADDER = { RULES: 15, START: 1500, RANGE: 1000, SHARE: { four: 0.2, single: 0.2, multi: 0.1, who: 0.05, ready: 0.05, yaku: 0.1, flush: 0.05, held: 0.05, heldfill: 0.05, wall: 0.05, value: 0.05, valuefill: 0.05 }, FIRST: 0.05, HALF: 300, WORST: 5, WHOLE: 25, PART: 10, BORROW: 0.3, PASS: 0.7, HABIT: 2, FLOOR: -1.5, BEYOND: 0.6, SPREAD: [4240, 66],
    SIDE: { four: 0.41, single: 0.34, multi: 0.27, held: 0.5, wall: 0.5 }, /* 单项榜里立直占几成，别的是副露：两样各打一半的人，分里本来就是这个比例（能读出来的多的，占得重） */
    FULL: { four: 0.127, single: 0.066, multi: 0.0457, who: 0.115, ready: 0.0918, yaku: 0.148, flush: 0.117, held: 0.128, heldfill: 0.129, wall: 0.082, value: 0.109, valuefill: 0.078 } }; /* 每种玩法平均一题的满分，把一题的分量化成“几题” */
  function modeOf(kind) { return kind.split("|")[0]; }
  /* what 是一种题的代号、几种题的名单，或者 mix（全部） */
  function listOf(what) { return Array.isArray(what) ? what : what === "mix" ? ALL : [what]; }
  function kindsOf(what, sits) { var modes = listOf(what); return KINDS.filter(function (kind) { return modes.indexOf(modeOf(kind)) >= 0 && sits.indexOf(kind.split("|")[1]) >= 0; }); }
  /* 网页在更新以前就开着的，画不出改过问法的题。KNOWS 是题的画法改到第几版了，开擂时网页报上来（只报一个 all 的算 1，什么都不报的算 0）。
     SINCE 是每种题现在的问法从第几版起就画得出，以后再改问法，KNOWS 加一，把改了的写成新的数。
     写着 5 的几种，问法没有变，是从那一版起才算积分：更早的网页说的对不上，也请他刷新 */
  var KNOWS = 5, SINCE = { four: 0, single: 0, multi: 0, who: 0, ready: 2, yaku: 5, flush: 5, held: 5, heldfill: 5, wall: 5, value: 5, valuefill: 5 };
  /* 现在的机器队是第几代。题答过就定了：每一代答过的题，选的什么、说几成，以后换了机器队也不改，页面上写明是旧版答的 */
  var TEAM = 2;
  function canShow(mode, knows) { return (mode in SINCE ? SINCE[mode] : KNOWS) <= knows; }
  /* 一轮里轮着出的是哪几份（kinds），一圈里各出几题（times） */
  function turnsOf(what, sits) {
    var kinds = kindsOf(what, sits), out = [];
    if (listOf(what).length < 2) return kinds.map(function (kind) { return { kinds: [kind], times: 1 }; });
    kinds.forEach(function (kind) {
      var name = modeOf(kind), whole = WHOLE.indexOf(name) >= 0, same = whole && out.filter(function (x) { return modeOf(x.kinds[0]) === name; })[0];
      if (same) same.kinds.push(kind); else out.push({ kinds: [kind], times: TURN[name] || 1 });
    });
    return out;
  }
  function between(x, low, high) { return Math.min(high, Math.max(low, x)); }
  /* 水平换成分 */
  /* 排名次的规矩：题少的照样上榜，照积分占个位置，可是不排名次，也当不了榜首。总榜答满 FEW 题排名次；单项榜答满 FEW 题，分立直、副露的两样各至少 FEW_SIDE 题。
     单项榜：一种玩法亲手答满 LISTED 题才列上去，正好是最短的一轮；分立直、副露的，两样各至少 EACH 题（两样轮着出，pass 一两题以后常是 4 比 6，所以不要求各一半）。不满 FEW 题，或者两样里有一样不满 FEW_SIDE 题的，标“题少” */
  var LISTED = 10, EACH_SIDE = 4, FEW = 20, FEW_SIDE = 8;
  function sitsOf(mode) { return KINDS.filter(function (kind) { return modeOf(kind) === mode; }).map(function (kind) { return kind.split("|")[1]; }); }
  function pointsOf(level) { return Math.round(level >= 0 ? LADDER.START + LADDER.RANGE * level : LADDER.START * Math.exp(level * LADDER.RANGE / LADDER.START)); }
  /* 实绩占几成，n 是一共答了几题 */
  function partOf(n) { return LADDER.FIRST + (1 - LADDER.FIRST) * n / (n + LADDER.HALF); }
  /* 只有猜立直家的铳牌，标准杆放在 low；立直家的手牌、立直时的山存量，基本功只比乱猜好一点，和副露的一样放正中间 */
  function parOf(kind, item) { var x = kind.split("|"); return x[1] === "riichi" && THEMES.waits[cellOf(x[0]).form] === x[0] ? item.low : (item.high + item.low) / 2; }
  /* 平均一题的满分。同一种玩法换了出法（差几步听牌从二选一改成四选一），能读出来的不一样多，新出的题自己带着（k.unit） */
  function unitOf(kind, item) { return item.unit || LADDER.FULL[modeOf(kind)]; }
  /* 一题记几分，都除以这种玩法平均一题的满分。value 是这一选的机会，result 是真得了几成。
     比最好的少了 high - value。全中的不扣；一分没得的，扣 (high - value) ÷ (1 - value)，把中了的时候没扣的找回来；一点读得了几成，就少扣几成。平均扣的正好是 high - value，和容不容易蹭到分没有关系。选了机会最大的，一点不扣，也就是拿满 */
  function markOf(kind, item, value, result) {
    var unit = unitOf(kind, item), par = parOf(kind, item), full = item.high - par, lost = Math.min((1 + LADDER.WORST) * full, Math.max(0, item.high - value) / Math.max(0.05, 1 - value)); /* 有的一点读题，再多选一张，平均比机器队选的还好一点点：也只拿满，不会超过满额 */
    return { full: full / unit, judged: (full - (1 - result) * lost) / unit, real: (result - par) / unit };
  }
  function makeLadder() {
    function each(make) { return SCORED.reduce(function (all, mode) { all[mode] = make(mode); return all; }, {}); }
    /* 每种玩法记：答了几题 n，满分 full，判断 judged，实绩 real；pass 了几题 passed，这些题的满分 left；
       满分、判断、实绩都是加起来的数，单位是“几题”。
       后五个给排行榜看：亲手答了几题 said，选的机会 value，最好的机会 best，真得的 got，机器队在同一题上真得的 theirs。有错、后来不算分的题，前面几个数里没有它，后五个里还有：答过几题、对了几成，不因为题下架就变。
       quit 是认输、超时的时候摊在桌上没有作答的题：按答错算分，所以 n、full、judged、real 里有它；可是他没有作答，说明不了他读得准不准，所以答了几题、对了几成、选得好不好，一概不算它。
       不然一题没答过的人也会上榜，正确率、“题少”、总账全跟着歪。
       sides 是同样的数按立直、副露分开再记一份，给单项榜用。over 是查异常用的：真得的比读牌的上限多多少 */
    function side() { return { n: 0, full: 0, judged: 0, real: 0, passed: 0, left: 0, said: 0, quit: 0 }; }
    function fresh() { return { by: each(function (mode) { return { n: 0, full: 0, judged: 0, real: 0, passed: 0, left: 0, quit: 0, said: 0, value: 0, best: 0, got: 0, theirs: 0, sides: sitsOf(mode).reduce(function (all, sit) { all[sit] = side(); return all; }, {}) }; }), over: [0, 0] }; }
    /* 换掉一种玩法里立直或者副露的那一份，别的照旧 */
    function onSide(x, kind, change) { var sit = kind.split("|")[1], sides = Object.assign({}, x.sides); sides[sit] = Object.assign({}, sides[sit]); change(sides[sit]); return Object.assign({}, x, { sides: sides }); }
    /* 每种玩法的水平。own 只看答了的题；pass 掉的题按 own 打折算进来（worth）：从 own 往下，一直折到比只看筋壁枚数还低一截（FLOOR）。折多少看这种玩法答了几题、pass 了几题：
       起先折掉三成，三成题 pass 掉的人还是折三成上下，一整类都 pass 的很快就折到底。所以 pass 只会少一点，不会多，短板藏不住 */
    function levels(state) {
      var part = partOf(SCORED.reduce(function (n, mode) { return n + state.by[mode].n; }, 0)), full = LADDER.WHOLE, sum = 0;
      function marks(x) { return (1 - part) * x.judged + part * x.real; }
      SCORED.forEach(function (mode) { full += state.by[mode].full; sum += marks(state.by[mode]); });
      return each(function (mode) {
        var x = state.by[mode], size = x.full + LADDER.PART, own = (marks(x) + LADDER.PART * LADDER.BORROW * sum / full) / size, worth = passedAt(x, own);
        return { own: own, worth: worth, level: (size * own + x.left * worth) / (size + x.left) };
      });
    }
    function passedAt(x, own) { var cut = (x.n + LADDER.PASS * LADDER.HABIT) / (x.n + x.passed + LADDER.HABIT); return own - (1 - cut) * Math.max(0, own - LADDER.FLOOR); }
    /* 单看一种玩法的水平，单项榜照它排：只看这种玩法自己的题，实绩占几成也只看这种玩法答了几题，别的玩法打得怎样不掺进来。
       立直和副露能读出来的差得远，只会看筋、壁、枚数的人，立直不吃亏，副露差一大截；混在一起加，专挑立直打，名次能反过来。
       所以两样各算各的水平，再按固定的份量（SIDE）合起来，和两样各打一半的人一样算；只打过一样的，单看那一样，不排名次（needs）。
       再往标准杆靠：垫 PART 题，自己的题照“两样各打一半的话等于打了几题”算（size），所以一样只打几题、另一样打很多，也当不了题多。只答三五题的冲不到前面 */
    function alone(state, mode) {
      var x = state.by[mode], part = partOf(x.n), sits = sitsOf(mode), level = 0, share = 0, thin = 0;
      sits.forEach(function (sit) {
        var y = x.sides[sit], w = sits.length < 2 ? 1 : sit === "riichi" ? LADDER.SIDE[mode] : 1 - LADDER.SIDE[mode], own;
        if (!(y.full > 0)) return;
        own = ((1 - part) * y.judged + part * y.real) / y.full;
        level += w * (y.full * own + y.left * passedAt(y, own)) / (y.full + y.left); share += w; thin += w * w / y.full;
      });
      if (!share) return 0;
      var size = share * share / thin;
      return level / share * size / (size + LADDER.PART);
    }
    /* 离上单项榜还差几题；给了 least、each（一共几题，立直、副露各几题）的，是离排名次还差几题。n 是一共还差几题，0 就是够了；sides 是立直、副露里不够的那一样，至少还要答几题。看的是亲手答了几题：认输、超时的时候摊开的那一题不算，答过以后才停用的题算 */
    function needs(state, mode, least, each) {
      var sits = sitsOf(mode), all = 0, sides = [];
      least = least || LISTED; each = each || EACH_SIDE;
      sits.forEach(function (sit) { var y = state.by[mode].sides[sit], more = Math.max(y.n > y.quit ? 0 : 1, (sits.length > 1 ? each : least) - y.said); all += y.said; if (more > 0) sides.push([sit, more]); });
      return { n: Math.max(0, least - all, sides.reduce(function (sum, x) { return sum + x[1]; }, 0)), sides: sits.length > 1 ? sides : [] };
    }
    /* 题少，不排名次：一共不满 FEW 题；或者立直、副露有一样不满 FEW_SIDE 题，另一样打再多，手气也都在这几题上 */
    function few(state, mode) { var sides = state.by[mode].sides, sits = sitsOf(mode); return state.by[mode].said < FEW || (sits.length > 1 && sits.some(function (sit) { return sides[sit].said < FEW_SIDE; })); }
    function sidesOf(state, mode) { var out = {}; sitsOf(mode).forEach(function (sit) { out[sit] = state.by[mode].sides[sit].said; }); return out; }
    function overall(state) { var by = levels(state); return SCORED.reduce(function (sum, mode) { return sum + LADDER.SHARE[mode] * by[mode].level; }, 0); }
    /* 这个水平的人在这一题上平均能得几成 */
    function usual(kind, item, level) { var par = parOf(kind, item); return between(par + level * (item.high - par), 0, item.high); }
    function count(state) { return SCORED.reduce(function (n, mode) { return n + state.by[mode].n; }, 0); }
    /* 给排行榜看的几个数记上一题：亲手答的才记 */
    function tellOf(x, item, mine, theirs) { x.said += 1; x.value += mine.value; x.best += item.high; x.got += mine.result; x.theirs += theirs; }
    return {
      fresh: fresh, overall: overall, alone: alone, needs: needs, few: few,
      /* 一题不算分了，但是答过它、对没对，榜上照样写着 */
      aside: function (state, kind, item, mine, theirs) { var by = Object.assign({}, state.by), mode = modeOf(kind); by[mode] = Object.assign({}, by[mode]); if (mine && !mine.quit) { tellOf(by[mode], item, mine, theirs); by[mode] = onSide(by[mode], kind, function (y) { y.said += 1; }); } return { by: by, over: state.over }; },
      expected: function (state, kind, item) { return usual(kind, item, levels(state)[modeOf(kind)].own); },
      /* pass 掉的题值几成：总账里拿它和机器队真得的比 */
      passed: function (state, kind, item) { return usual(kind, item, levels(state)[modeOf(kind)].worth); },
      /* 答了一题以后。mine 是 { value 这一选的机会, result 真得了几成, quit 认输、超时的时候没有作答 }，pass 掉的是 null；theirs 是机器队在同一题上真得了几成 */
      rate: function (state, kind, item, mine, theirs) {
        var mode = modeOf(kind), x = Object.assign({}, state.by[mode]), over = state.over;
        if (mine) {
          var mark = markOf(kind, item, mine.value, mine.result), most = Math.min(0.97, item.high + LADDER.BEYOND * (item.high - item.low));
          x.n += 1; x.full += mark.full; x.judged += mark.judged; x.real += mark.real; if (mine.quit) x.quit += 1; else tellOf(x, item, mine, theirs);
          x = onSide(x, kind, function (y) { y.n += 1; y.full += mark.full; y.judged += mark.judged; y.real += mark.real; if (mine.quit) y.quit += 1; else y.said += 1; });
          if (!mine.quit) over = [over[0] + mine.result - most, over[1] + most * (1 - most)];
        } else { var worth = (item.high - parOf(kind, item)) / unitOf(kind, item); x.passed += 1; x.left += worth; x = onSide(x, kind, function (y) { y.passed += 1; y.left += worth; }); }
        var by = Object.assign({}, state.by); by[mode] = x;
        return { by: by, over: over };
      },
      /* 这一题动的分里，有多少是选得好不好来的：假设真中没中正好是他平时的样子，水平会到哪里。剩下的就是真中没中来的 */
      chosen: function (state, kind, item, mine) {
        var mode = modeOf(kind), x = Object.assign({}, state.by[mode]), mark = markOf(kind, item, mine.value, mine.result), by = Object.assign({}, state.by);
        x.n += 1; x.full += mark.full; x.judged += mark.judged; x.real += levels(state)[mode].own * mark.full; by[mode] = x;
        return overall({ by: by, over: state.over });
      },
      /* 分数上下还有多少出入：一个标准差 */
      spread: function (state) { return Math.round(LADDER.SPREAD[0] / Math.sqrt(count(state) + LADDER.SPREAD[1])); },
      /* 每种玩法占总分几成，答了几题。alone 是单项分，和单项榜上的是同一个数，sides 是立直、副露各答了几题，need 是离上单项榜还差几题，due 是离排名次还差几题；points 是合成总分的时候用的那一份，没打过的玩法拿它来估 */
      byMode: function (state) { var by = levels(state); return SCORED.map(function (mode) { return { mode: mode, weight: LADDER.SHARE[mode], points: pointsOf(by[mode].level), alone: pointsOf(alone(state, mode)), answered: state.by[mode].said, sides: sidesOf(state, mode), need: needs(state, mode), due: needs(state, mode, FEW, FEW_SIDE), few: few(state, mode) }; }); },
      /* 积分的依据，给榜上看的：答了几题，真得了几成，机器队在同样这些题上真得了几成，选得有最好的几成好，实绩现在占几成；一共的，和分玩法的 */
      proof: function (state) {
        function share(x, y) { return y ? Math.round(1000 * Math.min(1, x / y)) / 1000 : 0; }
        function tell(list) { var s = { said: 0, value: 0, best: 0, got: 0, theirs: 0 }; list.forEach(function (mode) { Object.keys(s).forEach(function (key) { s[key] += state.by[mode][key]; }); }); return { n: s.said, got: share(s.got, s.said), theirs: share(s.theirs, s.said), chose: share(s.value, s.best) }; }
        var all = tell(SCORED);
        all.real = Math.round(1000 * partOf(count(state))) / 1000;
        all.out = all.n - SCORED.reduce(function (n, mode) { return n + state.by[mode].n - state.by[mode].quit; }, 0); /* 答过、后来停用了的题：还在答题数和正确率里，不动分 */
        all.modes = SCORED.filter(function (mode) { return state.by[mode].said; }).map(function (mode) { return Object.assign({ mode: mode }, tell([mode])); });
        return all;
      },
      /* 读牌有上限。从第一题累计到现在，真得的比“每一题都超出机器队六成的人”该有的还好出 4.5 个标准差，就不是读出来的 */
      impossible: function (state) { return count(state) >= 20 && state.over[0] > 4.5 * Math.sqrt(state.over[1]); },
    };
  }

  /* 总账：和机器队比，到底谁读得准。一轮的比分太看运气，所以从第一题起，每一题都拿您和机器队的得分相减（一题满分算 1），一直累计，不能重来。
     同一道题两边都做，两边选得一样就抵消了。一轮的比分里机器队 pass 掉的，这里也照它本来的答案算。
     没有作答的题另外记（passed、paid）：pass 的，还有认输、超时的时候桌上那一题。按自己水平打折算（同积分），减去机器队在那一题上平均该得的（它最有把握的那个答案有几成）。不然专挑没把握的 pass、没把握就认输，剩下的题就好看了。
     也不能当成答错，记进两边都答了的题里：那样一题不答的人放着一百轮，就能“证明”机器队更准。
     减的是“平均该得的”，不是它这一次真得的：减真得的，机器队碰巧答错，您没有作答，领先的把握反而涨。照平均该得的算，pass 只会赔，不会赚。
     这笔折算只用在一边：要判您更准，得把它也赔出去；判机器队更准的时候不算它，免得一样准的人光因为 pass 多就被判输。
     怎样才算分出来：先假设两边一样准，那每一题谁占便宜全是碰运气。拿 1 块钱本钱去赌“您更准”，每一题按差多少下注，赢了就涨，输了就缩。
     真的一样准的话，本钱涨到 100 倍的机会不到 1%，不管什么时候看、什么时候停。涨到了，而且至少比了 100 题、总账领先，就判您胜过机器队，挂上牌子。反过来判机器队更准，也是一样。
     牌子不是一挂到底：后来总账被追平，或者本钱缩回 10 倍以下，牌子就摘下来，要再涨到 100 倍才重新挂。只记一笔第几题的时候挂过。
     本钱不是一次押下去：先押一半，以后每比 100 题再押一点（第 k 次押 1/k(k+1)），所以以前打得差，后来打得好，照样翻得过来。注的大小有五种，平分。 */
  var BETS = [0.02, 0.05, 0.1, 0.2, 0.4], SURE = 100, DOUBT = 10, LEAST = 100;
  function newLedger() { return { n: 0, lead: 0, you: BETS.map(function () { return 0; }), machine: BETS.map(function () { return 0; }), beaten: 0, holds: 0, passed: 0, paid: 0 }; }
  function capital(purses) { return purses.reduce(function (sum, x) { return sum + x; }, 0) / BETS.length; }
  /* gap 是您得的减机器队得的。pass 是 1，这一题您没有答（pass、认输、超时），gap 是折算的；机器队也有一本自己的总账，对方没有答的在那一本里记 -1。折算只拿去赔，不拿去赢：
     没有作答的题，不管算出来多少，都不能让“这一边更准”的本钱涨 */
  function enter(ledger, gap, pass) {
    if (pass) gap = pass > 0 ? Math.min(0, gap) : Math.max(0, gap);
    var k = !pass && ledger.n % LEAST === 0 ? ledger.n / LEAST + 1 : 0, more = k ? 1 / (k * (k + 1)) : 0;
    function bet(purses, side) { return purses.map(function (x, i) { return Math.min(1e9, (x + more) * (1 + side * BETS[i] * gap)); }); }
    var next = { n: ledger.n + (pass ? 0 : 1), lead: ledger.lead + (pass ? 0 : gap), you: pass < 0 ? ledger.you : bet(ledger.you, 1), machine: pass > 0 ? ledger.machine : bet(ledger.machine, -1), beaten: ledger.beaten, holds: ledger.holds, passed: ledger.passed + (pass ? 1 : 0), paid: ledger.paid + (pass ? gap : 0) };
    var ahead = next.lead + Math.min(0, next.paid); /* 折算是多出来的，不算进领先 */
    if (next.n >= LEAST && ahead > 0 && capital(next.you) >= SURE) next.holds = 1;
    else if (ahead <= 0 || capital(next.you) < DOUBT) next.holds = 0;
    if (next.holds && !next.beaten) next.beaten = next.n; /* 头一次挂上牌子是比到第几题 */
    return next;
  }
  /* 给页面看的：两边都答了几题，领先几题，另外几题没有作答、折算多少题，谁更准（you、machine，没分出来是 null），证据偏向哪边（-1 是机器队更准，1 是您更准），头一次挂上牌子是第几题（没挂过是 0） */
  function ledgerView(ledger) {
    function part(purses) { return between(Math.log(Math.max(1, capital(purses))) / Math.log(SURE), 0, 1); }
    var better = ledger.holds ? "you" : ledger.n >= LEAST && ledger.lead < 0 && capital(ledger.machine) >= SURE ? "machine" : null;
    return { n: ledger.n, lead: Math.round(ledger.lead * 10) / 10, better: better, pull: better === "you" ? 1 : better === "machine" ? -1 : between(part(ledger.you) - part(ledger.machine), -0.96, 0.96), beaten: ledger.beaten, passed: ledger.passed, paid: Math.round(ledger.paid * 10) / 10 };
  }

  /* 人 pass 一题，机器队当场也 pass 掉到目前为止最没把握的那一题。 */
  function leastSure(rows, rankOf) {
    return rows.filter(function (row) { return !row.dropped; }).reduce(function (least, row) { return least === null || rankOf(row) < rankOf(least) ? row : least; }, null);
  }

  /* 一轮到现在的比分。roundMode 是这一轮的玩法，决定一点读按几分算；综合里会有零点几分，留一位小数 */
  function standing(rows, roundMode) {
    var sum = function (list, key) { return Math.round(10 * list.reduce(function (n, row) { return n + worthIn(roundMode, row.mode, row[key]); }, 0)) / 10; };
    return {
      mine: sum(rows, "points"), machine: sum(rows.filter(function (row) { return !row.dropped; }), "machine"),
      answered: rows.filter(function (row) { return !row.swapped; }).length, dropped: rows.filter(function (row) { return row.dropped; }).map(function (row) { return row.seq; }),
    };
  }

  function shuffled(items, randomInt) {
    var copy = items.slice(), i, j, t;
    for (i = copy.length - 1; i > 0; i -= 1) { j = randomInt(i + 1); t = copy[i]; copy[i] = copy[j]; copy[j] = t; }
    return copy;
  }

  /* 抽一轮：每份一张名单（选中的几张牌桌合在一起，题多的牌桌自然抽到得多），几份轮着出，times 是一圈里各出几题（不写就是各 1 题）。名单里只放这个人没见过的题。
     dealtOf 说这题发给过几个人：没发过的先出；哪一种的新题先出完了，就由还有新题的几种接着轮，都没有新题了才轮到旧题 */
  function drawRound(lists, size, randomInt, dealtOf, times) {
    var out = [], queues = lists.map(function (ids) { return shuffled(ids, randomInt).sort(function (a, b) { return dealtOf ? dealtOf(a) - dealtOf(b) : 0; }); });
    /* 一圈里的先后：一圈出 n 题的那份，匀着分在 n 段里，每段里的位置随便。所以只打半圈，各种玩法也差不多照比例出现 */
    function lap() {
      return lists.reduce(function (all, _, i) { for (var n = times ? times[i] : 1, j = 0, from = randomInt(1000003); j < n; j += 1) all.push([(j + from / 1000003) / n, i]); return all; }, []).sort(function (a, b) { return a[0] - b[0]; }).map(function (x) { return x[1]; });
    }
    function isNew(queue) { return queue.length && !(dealtOf && dealtOf(queue[0])); }
    while (out.length < size && queues.some(function (queue) { return queue.length; })) {
      var fresh = queues.some(isNew);
      lap().forEach(function (k) { if (out.length < size && (fresh ? isNew(queues[k]) : queues[k].length)) out.push(queues[k].shift()); });
    }
    return out;
  }

  /* 浏览器自带的 SHA-256 在非 https 下不能用，所以自己带一份 */
  function sha256(text) {
    var bytes = new TextEncoder().encode(text), l = bytes.length, n = ((l + 72) >> 6) << 6, m = new Uint8Array(n), v = new DataView(m.buffer), K = [], H = [], w = new Int32Array(64), p, f, c, o, i, x, a, b;
    m.set(bytes); m[l] = 128; v.setUint32(n - 4, l * 8);
    function frac(y) { return ((y - Math.floor(y)) * 4294967296) | 0; }
    function rr(y, k) { return (y >>> k) | (y << (32 - k)); }
    for (p = 2, c = 0; c < 64; p += 1) {
      for (f = 2; f * f <= p && p % f; f += 1);
      if (f * f > p) { if (c < 8) H[c] = frac(Math.sqrt(p)); K[c] = frac(Math.cbrt(p)); c += 1; }
    }
    for (o = 0; o < n; o += 64) {
      for (i = 0; i < 64; i += 1) w[i] = i < 16 ? v.getInt32(o + i * 4) : (w[i - 16] + (rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10))) | 0;
      x = H.slice();
      for (i = 0; i < 64; i += 1) {
        a = (x[7] + (rr(x[4], 6) ^ rr(x[4], 11) ^ rr(x[4], 25)) + ((x[4] & x[5]) ^ (~x[4] & x[6])) + K[i] + w[i]) | 0;
        b = ((rr(x[0], 2) ^ rr(x[0], 13) ^ rr(x[0], 22)) + ((x[0] & x[1]) ^ (x[0] & x[2]) ^ (x[1] & x[2]))) | 0;
        x = [(a + b) | 0, x[0], x[1], x[2], (x[3] + a) | 0, x[4], x[5], x[6]];
      }
      for (i = 0; i < 8; i += 1) H[i] = (H[i] + x[i]) | 0;
    }
    return H.map(function (value) { return (value >>> 0).toString(16).padStart(8, "0"); }).join("");
  }

  return {
    FULL: FULL, fullOf: fullOf, worthIn: worthIn, WRONG: WRONG, FILL: FILL, TILES: TILES, passesFor: passesFor, sparesFor: sparesFor, earnsPass: earnsPass, passesLeft: passesLeft, fairOf: fairOf, gradeOf: gradeOf, deadOf: deadOf, openOf: openOf, chanceOf: chanceOf, TOP: TOP, LISTED: LISTED, EACH_SIDE: EACH_SIDE, FEW: FEW, FEW_SIDE: FEW_SIDE, BEND: BEND, eachOf: eachOf, fine: fine, oddsOf: oddsOf, percentsOf: percentsOf, chancesOf: chancesOf, KINDS: KINDS, SCORED: SCORED, NEW: NEW, scored: scored, several: several, sitsOf: sitsOf, kindsOf: kindsOf, turnsOf: turnsOf, LADDER: LADDER, partOf: partOf, markOf: markOf, makeLadder: makeLadder, pointsOf: pointsOf, newLedger: newLedger, enter: enter, ledgerView: ledgerView, fillScore: fillScore, hits: hits, pointsFor: pointsFor, normalizeAnswer: normalizeAnswer,
    TEAM: TEAM, KNOWS: KNOWS, canShow: canShow, onGrid: onGrid, onDial: onDial, PRICES: PRICES, ALL: ALL, FORMS: FORMS, THEMES: THEMES, cellOf: cellOf, modesIn: modesIn, themeOf: themeOf, listOf: listOf, machineAnswer: machineAnswer, leaf: leaf, sealOf: sealOf, leastSure: leastSure, standing: standing, drawRound: drawRound, sha256: sha256,
  };
});
