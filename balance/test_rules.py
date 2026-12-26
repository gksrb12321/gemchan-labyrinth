"""New systems and matched-policy invariants."""
from collections import Counter
import unittest
from simulate import Engine, History, RULES, BUILDS, SKILLS, originals, new_monsters, fight, is_boss

class RuleTests(unittest.TestCase):
    def test_roster(self):
        base={m["id"]:m for m in originals()}
        new=new_monsters()
        self.assertEqual((len(base),len(new)),(32,35))
        self.assertEqual(len(BUILDS["skills"]),4)
        self.assertTrue(all(SKILLS[s]["reqLv"]==1 for s in BUILDS["skills"]))
        keys=["pattern","reactions"]
        for m in new:
            ref=base[m["baseId"]]
            for k in ("passive","shellHits"):
                self.assertEqual(m.get(k),ref.get(k))
            self.assertTrue(all(m[k] for k in keys))
            if is_boss(m):
                self.assertEqual((m["maxHp"],m["def"]),(ref["maxHp"],ref["def"]))
        self.assertEqual(Counter((m["tier"] for m in new))["최종 보스"],1)

    def test_fatigue_survives_guard_and_decays_on_different_attack(self):
        h=History()
        skills=["blade","shield","shield","blade","blade","blade","blade","bolt","blade"]
        f=RULES["repeatPower"]
        self.assertEqual([h.fatigue(k,RULES,False) for k in skills],
                         [1,1,1,f[1],f[2],f[3],f[3],1,1])
        h=History()
        self.assertEqual(h.fatigue("shield",RULES,False),1)
        self.assertEqual(h.repeats,0)
        self.assertEqual(h.last,"")

    def test_reaction_priority_and_never_reads_this_turn(self):
        mob=next(m for m in originals() if m["id"]=="boss_venoma")
        state=dict(turn=1,ehp=512,calc=0,poison=0,mp=50,maxMp=50)
        h=History()
        move,trigger=h.telegraph(mob,state,RULES)
        self.assertEqual(trigger,"cycle")
        h.repeats=2
        h.last_kind="physical"
        h.unguarded=2
        self.assertEqual(move,mob["pattern"][0])
        for t,reason in [(2,"repeat"),(3,"unguarded"),(4,"cycle"),(5,"repeat")]:
            state["turn"]=t
            move,trigger=h.telegraph(mob,state,RULES)
            self.assertEqual(trigger,reason)
            if t==4:
                self.assertEqual(move,mob["pattern"][1])

    def test_paired_replay_and_posture(self):
        mob=next(m for m in originals() if m["id"]=="boss_omega_bug")
        with Engine() as e:
            trace=[]
            a=fight(e,mob,"strategy",888,trace=trace)
            b=fight(e,mob,"blade",888)
            self.assertEqual(a,fight(e,mob,"strategy",888))
            for k in ["atk","maxHp","maxMp"]:
                self.assertEqual(a[k],b[k])
        self.assertGreater(a["breaks"],0)
        self.assertLessEqual(a["correct"],a["turns"])
        for i,t in enumerate(trace):
            self.assertLessEqual(t["spent"],t["ap"])
            self.assertLessEqual(t["ap"],2)
            self.assertTrue(all(s in BUILDS["skills"] for s in t["actions"]))
            self.assertEqual(t["exposed"],bool(i and trace[i-1]["broken"]))
            if t["broken"]:
                self.assertEqual(t["posture"][1],RULES["posture"][mob["tier"]])
            if t["exposed"]:
                self.assertEqual(t["posture"][0],0)

    def test_reflected_magic_earns_no_posture(self):
        mob=next(m for m in originals() if m["id"]=="mirror_slime")
        rules=dict(RULES,reactions=False)
        with Engine() as e:
            trace=[]
            fight(e,mob,"bolt",33,rules,trace)
            self.assertEqual(trace[1]["enemy"][0],trace[1]["enemy"][1])
            self.assertEqual(*trace[1]["posture"])
            self.assertFalse(trace[1]["answered"])

if __name__=="__main__":
    unittest.main()
