"""The reading model of the machine team: what one player can tell about the other three from what is on the table.

    pip install torch numpy
    python machine/reader.py examples/arena-sample/questions.jsonl           # one line for each player asked about
    python machine/reader.py examples/arena-sample/questions.jsonl --json    # every number the model gives

    from reader import Reader
    seen = Reader().read(question["q"])          # q as described in docs/arena-questions.md
    seen[2]["tenpai"], seen[2]["wins"]["4p"]     # is seat 2 tenpai, and can seat 2 win on the 4p

The model is given q, the part of a question that the answering player sees, and nothing else.
"""

import json
import math
import sys
from pathlib import Path

import torch
import torch.nn.functional as F
from torch import nn

WEIGHTS = Path(__file__).resolve().parent / "reader.safetensors"
KINDS = [f"{n}{suit}" for suit in "mps" for n in range(1, 10)] + [f"{n}z" for n in range(1, 8)]
CODE = {tile: i for i, tile in enumerate(KINDS)} | {"0m": 34, "0p": 35, "0s": 36}   # the red fives have their own codes
KIND = [*range(34), 4, 13, 22]                                                      # code -> kind
DISCARD, CHI, PON = 0, 1, 2


# ---- the position, as numbers ----

def dora(indicator):
    k = KIND[indicator]
    if k < 27:
        return k // 9 * 9 + (k + 1) % 9
    return 27 + (k - 26) % 4 if k < 31 else 31 + (k - 30) % 3


def look(q, group=0):
    """q in the form that the network takes. Seats are counted from the answering player: 0 is the player, 1 the next
    in turn, 2 the player across, 3 the one before."""
    me = q["me"]
    hand = [0] * 37
    for tile in q["hand"]:
        hand[CODE[tile]] += 1
    events = []                       # discards and calls: who, what, tile, how, called, place in the run, whose tile
    melds = [[] for _ in range(4)]
    last = [-1] * 4                   # the event of a seat's last discard
    declared = [-1] * 4               # the event of its riichi discard
    riichi = [False] * 4
    opened = [0] * 4                  # its melds when it last discarded
    declaring = drawn = None
    draws = 0
    for step in q["ev"]:
        what, who = step[0], (step[1] - me) % 4
        if what == "t":
            draws += 1
            if who == 0:
                drawn = CODE[step[2]]
                hand[drawn] += 1
        elif what == "r":
            declaring = who
        elif what == "a":
            riichi[who] = True
        elif what == "d":
            tile = CODE[step[2]]
            last[who], opened[who] = len(events), len(melds[who])
            if declaring == who:
                declared[who] = len(events)
            events.append([who, DISCARD, tile, step[3] + 2 * (declaring == who), 0, 0, 0])
            declaring = None
            if who == 0:
                hand[tile] -= 1
        elif what in ("c", "p"):
            tile, own = CODE[step[2]], [CODE[x] for x in step[3]]
            kinds = [KIND[x] for x in (tile, *own)]
            events[-1][4] = 1
            place = KIND[tile] - min(kinds) if what == "c" else 0
            events.append([who, CHI if what == "c" else PON, tile, 0, 0, place, (step[4] - me) % 4])
            melds[who].append(kinds)
            if who == 0:
                for x in own:
                    hand[x] -= 1
        else:
            raise ValueError(f"unknown step: {step}")
    if not q["ev"] or q["ev"][-1][0] != "t" or q["ev"][-1][1] != me:
        raise ValueError("the last step must be the draw of the answering player")
    if min(hand) < 0:
        raise ValueError("a tile left the hand that was not in it")

    own = [0] * 34
    for code, n in enumerate(hand):
        own[KIND[code]] += n
    seen = list(own)                  # copies of each kind that the player can see
    seen[KIND[CODE[q["dora"]]]] += 1
    for who, what, tile, _, called, _, _ in events:
        if what == DISCARD and not called:
            seen[KIND[tile]] += 1
    for kinds in sum(melds, []):
        for k in kinds:
            seen[k] += 1
    if max(seen) > 4:
        raise ValueError("a fifth copy of a tile is visible")

    def thrown(since, by):
        return {KIND[e[2]] for i, e in enumerate(events) if i > since and e[1] == DISCARD and by(e[0])}

    safe, passed = [], []
    for r in (1, 2, 3):
        # tiles that this player cannot win on now: own discards, and what others discarded after the riichi or, without
        # one, after the player's last discard
        safe.append(thrown(-1, lambda s: s == r) | thrown(declared[r] if riichi[r] else last[r], lambda s: s != r))
        # what others discarded since this player last changed the hand
        changed = max((i for i, e in enumerate(events) if e[0] == r and (e[1] != DISCARD or not e[3] & 1)), default=-1)
        passed.append(thrown(changed, lambda s: s != r))

    return dict(
        events=events, hand=own, seen=seen, safe=safe, passed=passed, drawn=drawn,
        red=[min(hand[c], 1) for c in (34, 35, 36)], indicator=CODE[q["dora"]], dora=dora(CODE[q["dora"]]),
        wind=q["wind"], number=q["kyoku"] - 1, honba=min(q["honba"], 15), sticks=min(q["sticks"], 15),
        dealer=(q["oya"] - me) % 4, wall=max(70 - draws, 0), group=group, melds=len(melds[0]),
        scores=[q["scores"][(me + i) % 4] // 100 for i in range(4)],
        others=[(int(riichi[r]), opened[r], sum(e[0] == r and e[1] == DISCARD for e in events)) for r in (1, 2, 3)])


# ---- the network ----

def unit(x):
    return x / torch.linalg.vector_norm(x, dim=-1, keepdim=True).clamp(min=0.05)


class Attention(nn.Module):
    """Queries and keys are scaled to length 1 and multiplied by a factor that each head has learned."""

    def __init__(self, d, heads):
        super().__init__()
        self.heads = heads
        self.q = nn.Linear(d, d)
        self.kv = nn.Linear(d, 2 * d)
        self.o = nn.Linear(d, d)
        self.s = nn.Parameter(torch.zeros(heads))

    def forward(self, x, memory=None, only_past=False):
        n, d = x.shape
        memory = x if memory is None else memory
        q = self.q(x).view(n, self.heads, -1).transpose(0, 1)
        k, v = self.kv(memory).view(len(memory), 2, self.heads, -1).permute(1, 2, 0, 3)
        factor = self.s.clamp(max=math.log(100)).exp() * math.sqrt(d / self.heads)   # the next call divides by this root
        y = F.scaled_dot_product_attention((unit(q) * factor[:, None, None])[None], unit(k)[None], v[None],
                                           is_causal=only_past)[0]
        return self.o(y.transpose(0, 1).reshape(n, d))


class Block(nn.Module):
    def __init__(self, d, heads, ff, looks_back):
        super().__init__()
        self.n1 = nn.LayerNorm(d)
        self.a = Attention(d, heads)
        self.n2 = nn.LayerNorm(d)
        self.f = nn.Sequential(nn.Linear(d, ff), nn.GELU(), nn.Identity(), nn.Linear(ff, d))
        if looks_back:
            self.n3 = nn.LayerNorm(d)
            self.c = Attention(d, heads)

    def forward(self, x, memory=None):
        x = x + self.a(self.n1(x), only_past=memory is None)
        if memory is not None:
            x = x + self.c(self.n3(x), memory)
        return x + self.f(self.n2(x))


class Network(nn.Module):
    """First the discards and calls are read in order, each with what came before it (the memory). Then 3 tokens for
    the opponents and 34 for the kinds of tile look at each other and back into the memory."""

    def __init__(self, d, enc, dec, h, ff):
        super().__init__()

        def table(n):
            return nn.Embedding(n, d)

        def numbers(n):
            return nn.Sequential(nn.Linear(n, d), nn.GELU(), nn.Linear(d, d))

        self.e_who, self.e_kind, self.e_tile, self.e_src, self.e_chi = table(4), table(7), table(37), table(4), table(4)
        self.e_called, self.e_flag, self.e_pos, self.e_ord = table(2), table(4), table(113), table(41)
        self.b_rw, self.b_rn, self.b_honba, self.b_kyo = table(4), table(4), table(16), table(16)
        self.b_dora, self.b_room, self.b_num = table(37), table(2), numbers(4)
        self.enc = nn.ModuleList(Block(d, h, ff, False) for _ in range(enc))
        self.ne = nn.LayerNorm(d)
        self.m_rel = table(5)
        self.t_id, self.t_own, self.t_vis, self.t_flag = table(34), table(5), table(5), nn.Linear(9, d)
        self.g_drawn, self.g_rw, self.g_rn = table(37), table(4), table(4)
        self.g_honba, self.g_kyo, self.g_dealer, self.g_wall = table(16), table(16), table(4), table(71)
        self.g_dora, self.g_room, self.g_nm, self.g_num = table(37), table(2), table(5), numbers(7)
        self.c_opp, self.c_ri, self.c_open, self.c_nd = table(3), table(2), table(5), table(41)
        self.dec = nn.ModuleList(Block(d, h, ff, True) for _ in range(dec))
        self.nd = nn.LayerNorm(d)
        self.head, self.bt, self.bc = nn.Linear(d, 15), nn.Linear(d, 64), nn.Linear(d, 5 * 64)
        self.head_t, self.head_s = nn.Linear(d, 1), nn.Linear(d, 8)

    def forward(self, p):
        """p comes from look(). Every output has the opponents in turn order after the player as its first dimension."""
        device = self.ne.weight.device

        def whole(x):
            return torch.tensor(x, dtype=torch.long, device=device)

        def real(x):
            return torch.tensor(x, dtype=torch.float32, device=device)

        def situation(rw, rn, honba, kyo, dora, room):
            return (rw.weight[p["wind"]] + rn.weight[p["number"]] + honba.weight[p["honba"]] + kyo.weight[p["sticks"]]
                    + dora.weight[p["indicator"]] + room.weight[p["group"]])

        # the memory; here seats are counted from the dealer
        who, what, tile, how, called, place, source = whole(p["events"]).view(len(p["events"]), 7).unbind(1)
        seat = F.one_hot((who - p["dealer"]) % 4, 4)
        discard = (what == DISCARD).long()
        turn = ((seat * discard[:, None]).cumsum(0) * seat).sum(1).clamp(max=40)
        events = (self.e_who((who - p["dealer"]) % 4) + self.e_kind(what) + self.e_tile(tile) + self.e_called(called)
                  + (self.e_src((source - p["dealer"]) % 4) + self.e_chi(place)) * (1 - discard)[:, None]
                  + self.e_pos.weight[1:len(who) + 1] + self.e_ord(turn) + self.e_flag(how) * discard[:, None])
        scores = real(p["scores"]) / 250 - 1
        start = (situation(self.b_rw, self.b_rn, self.b_honba, self.b_kyo, self.b_dora, self.b_room)
                 + self.b_num(scores.roll(-p["dealer"])) + self.e_pos.weight[0])
        memory = torch.cat([start[None], events])
        for layer in self.enc:
            memory = layer(memory)
        memory = self.ne(memory) + self.m_rel(torch.cat([whole([4]), who]))

        # the player's questions: 3 opponents, 34 kinds of tile
        table = (situation(self.g_rw, self.g_rn, self.g_honba, self.g_kyo, self.g_dora, self.g_room)
                 + self.g_drawn.weight[p["drawn"]] + self.g_dealer.weight[p["dealer"]]
                 + self.g_wall.weight[p["wall"]] + self.g_nm.weight[min(p["melds"], 4)]
                 + self.g_num(torch.cat([scores, real(p["red"])])))
        riichi, opened, discards = whole(p["others"]).unbind(1)
        opponents = (table + self.c_opp.weight + self.c_ri(riichi) + self.c_open(opened.clamp(max=4))
                     + self.c_nd(discards.clamp(max=40)))
        flags = real([[k == KIND[p["drawn"]], k == p["dora"], *(k in x for x in p["safe"]),
                       (p["seen"][k] - p["hand"][k]) / 4, *(k in x for x in p["passed"])] for k in range(34)])
        tiles = self.t_id.weight + self.t_own(whole(p["hand"])) + self.t_vis(whole(p["seen"])) + self.t_flag(flags)
        y = torch.cat([opponents, tiles])
        for layer in self.dec:
            y = layer(y, memory)
        c, t = self.nd(y).split([3, 34])
        z = (self.head(t).view(34, 5, 3).permute(2, 1, 0)
             + torch.einsum("kd,rjd->rjk", self.bt(t), self.bc(c).view(3, 5, 64)) / 8)
        return dict(wins=z[:, 0].sigmoid(), waits=z[:, 1].sigmoid(), holds=z[:, 2:].sigmoid(),
                    tenpai=self.head_t(c)[:, 0].sigmoid(), far=self.head_s(c).softmax(1))


def load(path):
    """(settings, arrays) of a .safetensors file: the length of a header, the header, then plain numbers. Reading it
    runs no code."""
    raw = bytearray(Path(path).read_bytes())
    start = 8 + int.from_bytes(raw[:8], "little")
    header = json.loads(raw[8:start])
    settings = json.loads(header.pop("__metadata__")["args"])
    arrays = {}
    for name, x in header.items():
        begin, end = x["data_offsets"]
        arrays[name] = torch.frombuffer(raw, dtype={"F32": torch.float32}[x["dtype"]], count=(end - begin) // 4,
                                        offset=start + begin).view(x["shape"])
    return settings, arrays


class Reader:
    def __init__(self, path=WEIGHTS, device="cpu"):
        settings, arrays = load(path)
        self.net = Network(*(settings[k] for k in ("d", "enc", "dec", "h", "ff"))).to(device).eval()
        self.net.load_state_dict(arrays)

    @torch.inference_mode()
    def read(self, q, group=0):
        """What the model makes of the other three players, by seat (0 to 3, as in the question). The games it was
        trained on came from two groups of players; ``group`` says which of them a position is like: 0 for the stronger
        group, 1 for the other."""
        out = {k: v.cpu().tolist() for k, v in self.net(look(q, group)).items()}
        return {(q["me"] + 1 + i) % 4: dict(
            tenpai=out["tenpai"][i],
            wins=dict(zip(KINDS, out["wins"][i])),
            waits=dict(zip(KINDS, out["waits"][i])),
            holds=dict(zip(KINDS, zip(*out["holds"][i]))),
            far=out["far"][i]) for i in range(3)}


def main(args):
    files = [x for x in args if not x.startswith("-")]
    if len(files) != 1 or set(args) - set(files) - {"--json"}:
        sys.exit("usage: python machine/reader.py QUESTIONS.jsonl [--json]")
    reader = Reader()
    with open(files[0], encoding="utf-8") as source:
        for line in filter(str.strip, source):
            question = json.loads(line)
            q = question["q"]
            seen = reader.read(q)
            if "--json" in args:
                print(json.dumps({"id": question["id"], "seats": seen}))
                continue
            for seat in q["target"] or sorted(seen):
                best = sorted(seen[seat]["wins"].items(), key=lambda x: -x[1])[:6]
                print(f"{question['id']}  {q['mode']:<9}  seat {seat}  tenpai {seen[seat]['tenpai']:6.1%}   wins on  "
                      + "  ".join(f"{tile} {p:.1%}" for tile, p in best))


if __name__ == "__main__":
    main(sys.argv[1:])
