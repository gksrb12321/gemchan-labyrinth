"""Gem-chan balance simulator. The supplied JS engine resolves the actual casts and turn ends."""
from __future__ import annotations
import argparse
import json
import os
import subprocess
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

HERE = Path(__file__).resolve().parent
def game_path():
    custom = os.environ.get("GEMCHAN_ROOT")
    candidates = [Path(custom)] if custom else [HERE.parent, HERE.parent / "gemchan-labyrinth-main"]
    for path in candidates:
        if (path / "src/engine/combat.js").is_file() and (path / "data/floors/b10f.json").is_file():
            return path.resolve()
    raise FileNotFoundError(
        "원본 게임을 찾을 수 없습니다. balance 폴더를 src와 data가 있는 원본 프로젝트 루트에 "
        "놓거나 GEMCHAN_ROOT를 원본 프로젝트 경로로 지정해 주세요."
    )

GAME = game_path()
BOSSES = ("수문장","최종 보스")
CONDITIONS = {"repeat","unguarded","turtling","low_hp","high_calc","magic_last",
              "physical_last","low_mp","after_break","poisoned"}
ANSWERS = {"magic":"bolt","physical":"blade","burst":"burst","defense":"shield"}
def read(path):
    return json.loads(Path(path).read_text(encoding="utf8"))

BUILDS = read(HERE/"builds.json")
SKILLS = {s["id"]:s for s in read(GAME/"data/skills.json")["skills"]}
RULES = read(HERE/"rules.json")
FLOORS = [read(GAME/f"data/floors/b{n}f.json") for n in range(1,11)]

def is_boss(mob):
    return mob["tier"] in BOSSES

def original_answer(move):
    typ = move["type"]
    if typ in ("heavy","self_destruct","venoma_bloom","omega_mirror","proto_beam",
               "axiom_judgment","poison_detonate","inferno_overheat","frost_gaze"):
        return "defense"
    if move.get("shield") or typ in ("gravity_strike","silence_cast","copy_counter"):
        return "physical"
    if typ in ("charge","sever_calc","omega_beam","pierce_beam"):
        return "burst"
    return "magic"

def originals():
    """Derive telegraphs and conditional variations without editing the original JSON."""
    mobs = []
    for n,f in enumerate(FLOORS,1):
        for base in f["monsters"]:
            pattern = [dict(a,answer=original_answer(a)) for a in base["pattern"]]
            strongest = max(pattern,key=lambda a:a["dmg"])
            # Pause the phase cycle while a reaction is telegraphed.
            dmg = round(strongest["dmg"] * (0.36 if n==1 else 1.12))
            counter = dict(type="heavy",dmg=dmg,answer="defense",label=f"반복 간파 ({dmg})")
            if n==1:
                counter.update(type="attack",answer="defense",label=f"빈틈이 큰 응수 ({dmg})")
            second = dict(type="attack",dmg=round(dmg*.75),answer="magic",
                          label="방어 틈 찌르기",pierceShield=True)
            reactions = [dict(when="repeat",cooldown=2,intent=counter),
                         dict(when="turtling",cooldown=3,intent=second)]
            if is_boss(base):
                reactions.append(dict(when="unguarded",cooldown=3,
                                      intent=dict(strongest,answer="defense")))
            mobs.append(dict(base,floorId=f["floorId"],pattern=pattern,reactions=reactions))
    return mobs

def new_monsters():
    source = read(HERE/"monsters_35.json")
    assert source["answerSkills"] == ANSWERS
    assert set(source["conditions"]) == CONDITIONS
    mobs = source["monsters"]
    bases = {(m["floorId"],m["id"]):m for m in originals()}
    assert len(mobs)==len({m["id"] for m in mobs})==len({m["name"] for m in mobs})==35
    assert not set(m["id"] for m in mobs) & {k[1] for k in bases}
    assert set(bases) == set((m["floorId"],m["baseId"]) for m in mobs)
    for m in mobs:
        assert m["pattern"] and m["reactions"] and m["maxHp"]>0 and m["def"]>=0
        assert all(r["when"] in CONDITIONS and r["cooldown"]>=1 for r in m["reactions"])
        for a in m["pattern"]+[r["intent"] for r in m["reactions"]]:
            assert a["answer"] in ANSWERS and a["label"] and a["dmg"]>=0
    assert Counter(m["floorId"] for m in mobs if is_boss(m))==Counter(BUILDS["floors"].keys())
    return mobs

class Engine:
    """Use one local process per worker and reset every enemy, player and RNG per fight."""
    def __init__(self):
        self.proc = subprocess.Popen(["node",str(HERE/"bridge.mjs"),str(GAME)],
            text=True, encoding="utf8", stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    def __enter__(self):
        return self
    def __exit__(self,*exc):
        self.proc.stdin.close()
        self.proc.wait()
        self.proc.stdout.close()
    def call(self,op,**kw):
        self.proc.stdin.write(json.dumps(dict(op=op,**kw),ensure_ascii=False)+"\n")
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        if not line:
            raise RuntimeError("Node bridge stopped")
        out = json.loads(line)
        if "error" in out:
            raise RuntimeError(out["error"])
        return out

@dataclass
class History:
    gauge: int = 0
    last: str = ""
    repeats: int = 0
    defended: int = 0
    unguarded: int = 0
    exposed: bool = False
    cursor: int = 0
    ready: dict = field(default_factory=dict)
    last_kind: str = ""

    def fatigue(self,skill,rules,tutorial):
        """A defensive cast neither adds fatigue nor clears attack history."""
        if SKILLS[skill]["kind"]=="defense":
            return 1.
        self.repeats = self.repeats+1 if self.last==skill else 1
        self.last = skill
        scale = rules["repeatPower"]
        value = scale[min(self.repeats,len(scale))-1]
        return max(value,rules["tutorialRepeatFloor"]) if tutorial else value

    def telegraph(self,m,s,rules):
        conditions = {
            "repeat":self.repeats>=2 and bool(self.last_kind),
            "unguarded":self.unguarded>=2, "turtling":self.defended>=2,
            "low_hp":s["ehp"] <= m["maxHp"]*.4, "high_calc":s["calc"]>=70,
            "magic_last":self.last_kind=="magic","physical_last":self.last_kind=="physical",
            "low_mp":s["mp"]<=s["maxMp"]*.25, "after_break":self.exposed,
            "poisoned":s["poison"]>0}
        if rules["mechanics"] and rules["reactions"]:
            for i,r in enumerate(m["reactions"]):
                if conditions[r["when"]] and s["turn"]>=self.ready.get(i,1):
                    self.ready[i] = s["turn"]+r["cooldown"]+1
                    return r["intent"],r["when"]
        action = m["pattern"][self.cursor%len(m["pattern"])]
        self.cursor += 1
        return action,"cycle"

def choose(bot,s,move,answer,h,answered,used,m):
    """Choose from payable slots using visible information only, never later rolls."""
    choices = s["costs"]
    if bot!="strategy":
        return bot if bot in choices else None
    if not choices:
        return None
    # No magic is worth taking the native reflection.
    if s["reflect"]:
        choices = [i for i in choices if SKILLS[i]["kind"]!="magic"]
    required = ANSWERS[answer]
    if not answered and required in choices:
        # When an opening costs 1 AP, lead with another attack to avoid repeating
        # the previous finisher. Never sacrifice a needed guard for the lead-in.
        if not used and h.last==required and required in ("bolt","blade"):
            other = "blade" if required=="bolt" else "bolt"
            if (other in choices and s["ap"]>=2
                    and s["mp"]>=s["costs"][other][1]+s["costs"][required][1]
                    and not (move.get("poison") or move.get("burn"))
                    and s["hp"]>=s["maxHp"]*.42):
                return other
        return required
    if (not used and "burst" in choices and s["calc"]>=100 and h.last!="burst"
            and not (m["floorId"]=="B8F" and s["turn"]%2==0)):
        return "burst"
    if ("shield" in choices and "shield" not in used and move["dmg"]>0
            and not move.get("pierceShield") and s["shield"] < move["dmg"]*.6
            and (s["hp"]<s["maxHp"]*.55 or move.get("poison") or move.get("burn")
                 or move["dmg"]>=s["maxHp"]*.2 or h.unguarded>0)):
        return "shield"
    magic_poor = (m["floorId"]=="B8F" or (m["floorId"]=="B10F" and s["turn"]%3==0))
    prefer = ["blade","bolt"] if magic_poor or s["esh"] else ["bolt","blade"]
    if m.get("passive")=="immunity_switch":
        prefer = ["blade","bolt"] if s["turn"]%2==1 else ["bolt","blade"]
    if h.last==prefer[0]:
        prefer.reverse()
    for skill in prefer:
        if skill in choices:
            return skill
    return "shield" if "shield" in choices and "shield" not in used else None

def scaled(move,scale):
    # Keep the source's computations of poison, focus, phase damage, enrage etc.
    out = move.copy()
    for key in ("dmg","overclockDmg","bloomDmg","perPoisonDmg"):
        if move.get(key):
            out[key] = max(1,int(move[key]*scale+.5))
    return out

def fight(engine,mob,bot,seed,rules=RULES,trace=None):
    f = mob["floorId"]
    n = int(f[1:-1])
    build = dict(BUILDS["floors"][f], skills=BUILDS["skills"])
    s = engine.call("start",mob=mob,floor=f,build=build,seed=seed)
    stats = {k:s[k] for k in ("maxHp","maxMp","atk")}
    mechanics = rules["mechanics"]
    boss = is_boss(mob)
    threshold = rules["posture"][mob["tier"]]
    power = rules["tutorialBossGuard"] if boss and n==1 and mechanics else 1.
    reward = rules["counterPower"][n-1] if boss and mechanics else 1.
    h = History()
    counts = Counter()
    for turn in range(1,31):
        assert s["turn"]==turn and 1<=s["ap"]<=2
        move,reason = h.telegraph(mob,s,rules)
        answer = move["answer"]
        if s["reflect"] and answer in ("magic","burst"):
            answer = "physical"
        if reason!="cycle":
            counts["react"]+=1
        initial = s
        before = h.gauge
        answered = False
        used = []
        multipliers = []
        paid = 0
        h.last_kind = ""
        while s["ap"] and not s["outcome"]:
            skill = choose(bot,s,move,answer,h,answered,used,mob)
            if not skill:
                break
            used.append(skill)
            paid += s["costs"][skill][0]
            assert paid <= initial["ap"] <= 2
            kind = SKILLS[skill]["kind"]
            guard = kind=="defense"
            if not guard:
                h.last_kind = kind
            penalty = h.fatigue(skill,rules,n==1)
            if not mechanics:
                penalty = 1.
            counts["tired"] += int(penalty<1)
            factor = 1 if guard else power*penalty*(rules["breakPower"] if h.exposed else 1)
            if not guard and (answered or skill==ANSWERS[answer]):
                factor *= reward
            multipliers.append(round(factor,4))
            prev = s
            s = engine.call("cast",id=skill,power=factor,intent=move if len(used)==1 else None)
            landed = s["ehp"]<prev["ehp"] or s["esh"]<prev["esh"]
            # The bot remembers its choice even in the no-mechanics control.
            correct = (landed or guard) and not answered and skill==ANSWERS[answer]
            if correct:
                answered = True
            if mechanics and (landed or guard):
                counts["correct"] += int(correct)
                points = (0 if guard else rules["perAttackAP"]*SKILLS[skill]["ap"])
                if correct:
                    points += rules["correctBonus"]
                h.gauge += int(points*penalty+.5)
        h.defended = h.defended+1 if "shield" in used else 0
        h.unguarded = h.unguarded+1 if "shield" not in used else 0
        h.gauge = min(h.gauge,threshold)
        peak = h.gauge
        broken = not s["outcome"] and h.gauge>=threshold
        if broken:
            h.gauge = 0
            counts["breaks"]+=1
        if not s["outcome"]:
            attack = (dict(type="stagger",dmg=0,label="자세 붕괴") if broken else
                      scaled(move,rules["counterDamageTaken"] if mechanics and answered else 1))
            s = engine.call("end",intent=attack,mpGain=rules["breakMP"] if broken else 0)
        if trace is not None:
            trace.append(dict(turn=turn,reason=reason,intent=move["label"],answer=answer,
                actions=used,power=multipliers,answered=answered,exposed=h.exposed,
                posture=[before,peak],broken=broken,ap=initial["ap"],spent=paid,
                hp=[initial["hp"],s["hp"]],enemy=[initial["ehp"],s["ehp"]],
                mpStart=initial["mp"],calcStart=initial["calc"],outcome=s["outcome"]))
        h.exposed = broken
        if s["outcome"]:
            break
    return dict(seed=seed,bot=bot,floor=f,id=mob["id"],tier=mob["tier"],outcome=s["outcome"] or "timeout",
                turns=turn,hp=s["hp"],enemyHp=s["ehp"],**stats,
                **{k:counts[k] for k in ("correct","breaks","tired","react")})

def main():
    p = argparse.ArgumentParser(description="Replay one encounter as JSON, including the full turn trace.")
    p.add_argument("--id", default="boss_omega_bug",help="Monster id, original or new")
    p.add_argument("--bot", choices=["blade","bolt","burst","strategy"],default="strategy")
    p.add_argument("--seed",type=int,default=20300000)
    p.add_argument("--rules",type=Path,default=HERE/"rules.json")
    args=p.parse_args()
    mob=next((m for m in originals()+new_monsters() if m["id"]==args.id),None)
    if mob is None:
        p.error("Unknown monster")
    trace=[]
    with Engine() as engine:
        result=fight(engine,mob,args.bot,args.seed,read(args.rules),trace)
    print(json.dumps(dict(result=result,trace=trace),ensure_ascii=False,indent=2))

if __name__=="__main__":
    main()
