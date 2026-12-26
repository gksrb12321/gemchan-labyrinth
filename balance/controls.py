"""Controlled variants and additional single-button policies on the original bosses."""
from argparse import ArgumentParser
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from collections import defaultdict
from benchmark import save_csv, summarize
from simulate import HERE, RULES, Engine, originals, is_boss, fight

def job(args):
    n,mob,count=args
    settings={
        "full":RULES,
        "engine_only":dict(RULES,mechanics=False),
        "no_posture":dict(RULES,perAttackAP=0,correctBonus=0),
        "no_answer":dict(RULES,correctBonus=0,counterDamageTaken=1,counterPower=[1]*10),
        "no_fatigue":dict(RULES,repeatPower=[1]),
        "no_reactions":dict(RULES,reactions=False),
    }
    rows=[]
    with Engine() as engine:
        for label,rule in settings.items():
            bots=["strategy"]
            if n<=2:
                bots.append("blade")
                if label in ("engine_only","full"):
                    bots.extend(["bolt","burst"])
            for bot in bots:
                for j in range(count):
                    r=fight(engine,mob,bot,47000000+n*10000+j,rule)
                    rows.append(dict(variant=label,**r))
    return rows

def controls(count,workers,out):
    out.mkdir(parents=True,exist_ok=True)
    bosses=[m for m in originals() if is_boss(m)]
    jobs=[(n,m,count) for n,m in enumerate(bosses,1)]
    groups=defaultdict(list)
    with ProcessPoolExecutor(workers) as pool:
        rows=[r for results in pool.map(job,jobs) for r in results]
    save_csv(out/"control_fights.csv",rows)
    for r in rows:
        groups[r['variant'],r['bot'],r['floor']].append(r)
    stats=[dict(variant=label,bot=b,floor=f,**summarize(group))
           for (label,b,f),group in groups.items()]
    save_csv(out/"controls.csv",stats)
    print("Control encounters",len(rows))
if __name__=="__main__":
    p=ArgumentParser()
    p.add_argument("--n",type=int,default=100)
    p.add_argument("--workers",type=int,default=3)
    p.add_argument("--out",type=Path,default=HERE/"results")
    a=p.parse_args()
    controls(a.n,a.workers,a.out)
