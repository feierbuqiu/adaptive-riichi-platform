"""The weights are the released ones, and the model gives the stored numbers: python machine/test_reader.py

expected.json holds, for every sample question and each of the other three seats, the chance of tenpai and the 34
chances of winning on a tile. They were computed with a second implementation of the network, not with reader.py.
"""

import hashlib
import json
import unittest
from pathlib import Path

from reader import KINDS, WEIGHTS, Reader, look

HERE = Path(__file__).resolve().parent
SAMPLES = HERE.parent / "examples" / "arena-sample" / "questions.jsonl"
GAP = 0.0002      # the stored numbers have four decimals


class TestReader(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.reader = Reader()
        cls.questions = [json.loads(line) for line in SAMPLES.read_text(encoding="utf-8").splitlines()]

    def test_the_weights_are_the_released_ones(self):
        digest = hashlib.sha256(WEIGHTS.read_bytes()).hexdigest()
        self.assertIn(f"`{digest}`", (HERE / "README.md").read_text(encoding="utf-8"))

    def test_the_sample_questions_are_read_as_stored(self):
        stored = json.loads((HERE / "expected.json").read_text(encoding="utf-8"))
        self.assertEqual(sorted(stored), sorted(question["id"] for question in self.questions))
        for question in self.questions:
            seen = self.reader.read(question["q"])
            self.assertEqual(sorted(stored[question["id"]]), sorted(map(str, seen)))
            for seat, (tenpai, wins) in stored[question["id"]].items():
                with self.subTest(question=question["id"], seat=seat):
                    self.assertAlmostEqual(seen[int(seat)]["tenpai"], tenpai, delta=GAP)
                    for tile, chance in zip(KINDS, wins, strict=True):
                        self.assertAlmostEqual(seen[int(seat)]["wins"][tile], chance, delta=GAP, msg=tile)

    def test_what_the_format_cannot_hold_is_refused(self):
        q = self.questions[0]["q"]
        for steps in ([], [["k", 0, "1m"], *q["ev"]], q["ev"][:-1]):
            with self.assertRaises(ValueError):
                look({**q, "ev": steps})


if __name__ == "__main__":
    unittest.main()
