"""Regression checks for the Python simulator's bridge to the supplied combat.js."""
import unittest

from simulate import Engine, new_monsters, originals


STAGGER = {"type": "stagger", "dmg": 0, "label": "자세 붕괴"}


class EngineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original = {m["id"]: m for m in originals()}
        cls.engine = Engine()
        cls.addClassCleanup(cls.engine.__exit__, None, None, None)

    def start(self, enemy="mirror_warden", roll=0.99, **options):
        mob = self.original[enemy] if isinstance(enemy, str) else enemy
        return self.engine.call("start", mob=mob, floor=mob["floorId"],
                                fixedRoll=roll, seed=1, **options)

    def cast(self, skill, power=1):
        return self.engine.call("cast", id=skill, power=power)

    def end(self, intent=STAGGER, mp_gain=0):
        return self.engine.call("end", intent=intent, mpGain=mp_gain)

    def test_original_mirror_warden_sequence(self):
        # Recorded directly via the unmodified JS API with rng = () => 0.99.
        # Fresh character, native skill power, no reactions or posture effects.
        self.start(strictAp=False)
        keys = ("turn", "hp", "mp", "ap", "shield", "calc", "ehp", "esh", "reflect")
        expected = [
            (2, 80, 50, 2, 6, 32, 150, 0, False),
            (3, 76, 47, 2, 0, 42, 106, 24, True),
            (4, 76, 41, 2, 1, 55, 106, 5, False),
        ]
        actions = [("bolt", "shield"), ("bolt", "bolt"), ("blade", "shield")]
        for pair, intent, result in zip(actions, self.original["mirror_warden"]["pattern"], expected):
            for skill in pair:
                self.cast(skill)
            state = self.end(intent)
            self.assertEqual(tuple(state[k] for k in keys), result)
        state = self.cast("burst")
        self.assertEqual(tuple(state[k] for k in keys), (4, 76, 27, 0, 1, 70, 52, 0, False))

    def test_strict_budget_drops_critical_refund_only(self):
        self.start(roll=0, strictAp=False)
        native = self.cast("blade")
        self.assertEqual(native["ap"], 2)  # A paid critical refunded one AP.
        self.start(roll=0)
        strict = self.cast("blade")
        self.assertEqual(strict["ap"], 1)
        for field in ("mp", "calc", "ehp"):
            self.assertEqual(strict[field], native[field])
        second = self.cast("blade")
        self.assertEqual((second["ap"], second["costs"]), (0, {}))
        self.assertEqual(self.end()["ap"], 2)

    def test_power_and_mana_do_not_leak_between_fights(self):
        first = self.start()
        self.assertEqual(first["costs"], {"bolt": [1, 4], "shield": [1, 6],
                                         "blade": [1, 5], "burst": [2, 14]})
        weak = self.cast("bolt", 0.5)
        normal = self.cast("bolt")
        self.assertEqual((weak["ehp"], normal["ehp"], normal["mp"]), (159, 141, 47))
        self.assertEqual(self.end(mp_gain=25)["mp"], first["maxMp"])
        self.cast("bolt", 2)
        self.assertEqual(self.start(), first)
        fresh = self.cast("bolt")
        self.assertEqual((fresh["ehp"], fresh["mp"]), (150, 51))

    def test_new_venoma_inherits_toxic_mist_even_when_staggered(self):
        boss = next(m for m in new_monsters() if m["baseId"] == "boss_venoma")
        self.assertNotEqual(boss["id"], "boss_venoma")
        self.start(boss)
        after = self.end()
        self.assertEqual((after["hp"], after["poison"]), (74, 1))
        self.start("corroded_homunculus")
        control = self.end()
        self.assertEqual((control["hp"], control["poison"]), (80, 0))

    def test_inferno_enrage_overrides_stagger_at_turn_11(self):
        self.start("boss_inferno")
        for turn in range(1, 11):
            after = self.end()
            # The field adds a burn stack after ticking the previous stack.
            self.assertEqual(after["hp"], 80 - 4 * (turn - 1))
        self.assertEqual(after["turn"], 11)
        result = self.end()
        self.assertEqual((result["outcome"], result["hp"]), ("defeat", 0))


if __name__ == "__main__":
    unittest.main()
