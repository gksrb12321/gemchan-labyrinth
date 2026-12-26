"""Paired holdout on each roster. One row per independent encounter, then one per paired run."""
import argparse
import csv
import json
import math
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from statistics import mean, median
from simulate import HERE, Engine, originals, new_monsters, is_boss, fight, read

BOTS = ("blade", "strategy")
def save_json(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2)+"\n",encoding="utf8")

def save_csv(path, rows):
    with path.open("w",encoding="utf-8-sig",newline="") as fh:
        writer = csv.DictWriter(fh,fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)

def summarize(rows):
    turns = sorted(x["turns"] for x in rows if x["outcome"]=="victory")
    def quantile(q):
        return turns[math.ceil(q*len(turns))-1] if turns else None
    def avg(k):
        return round(mean(x[k] for x in rows),3)
    hist = dict(sorted(Counter(turns).items()))
    return dict(attempts=len(rows),wins=len(turns),timeouts=sum(x["outcome"]=="timeout" for x in rows),
                meanWinTurns=round(mean(turns),3) if turns else None,median=median(turns) if turns else None,
                p05=quantile(.05),p95=quantile(.95),in8to12=sum(8<=t<=12 for t in turns),
                under8=sum(t<8 for t in turns),over12=sum(t>12 for t in turns),
                meanBreaks=avg("breaks"),meanAnswers=avg("correct"),meanReactions=avg("react"),
                meanFatigued=avg("tired"),meanEndHP=avg("hp"),meanEnemyHP=avg("enemyHp"),
                winHistogram=json.dumps(hist,separators=(",",":")))

def execute(job):
    roster, mob, slot, base_seed, count, bots, config = job
    rows, samples = [], []
    with Engine() as engine:
        for i in range(count):
            # Stable distinct streams per enemy, with the same seed for both policies.
            seed = base_seed + 10000*slot + i
            for bot in bots:
                sample = [] if i==0 and is_boss(mob) else None
                result = fight(engine,mob,bot,seed,config,sample)
                row = dict(run=i+1,roster=roster,**result)
                rows.append(row)
                if sample:
                    samples.append(dict(result=row,trace=sample))
    return rows,samples

def summarize_routes(rows,count):
    # HP/MP reset at each encounter. Later observations from a failed run are diagnostics.
    groups = defaultdict(list)
    for r in rows:
        groups[(r["run"],r["roster"],r["bot"])].append(r)
    routes = []
    for i in range(1,count+1):
        summary={"run":i}
        for roster in ("original","new"):
            for bot in BOTS:
                key=f"{roster}_{bot}"
                items=groups[i,roster,bot]
                boss=[r for r in items if r["tier"] in ("수문장","최종 보스")]
                assert len(boss)==10
                summary[key+"_bossStop"]=next((r["floor"] for r in boss if r["outcome"]!="victory"),"clear")
                summary[key+"_allStop"]=next((r["floor"] for r in items if r["outcome"]!="victory"),"clear")
                summary[key+"_all10InWindow"]=int(all(
                    r["outcome"]=="victory" and 8<=r["turns"]<=12 for r in boss))
        routes.append(summary)
    return routes

def benchmark(count, workers, base_seed, out, rules, bosses_only=False):
    if not 1<=count<=10000:
        raise ValueError('count must be 1..10000')
    out.mkdir(parents=True,exist_ok=True)
    jobs=[]
    mob_names={}
    for label,monsters in [("original",originals()),("new",new_monsters())]:
        for m in monsters:
            if bosses_only and not is_boss(m):
                continue
            mob_names[m["id"]]=m["name"]
            jobs.append((label,m,len(jobs),base_seed,count,BOTS,rules))
    data=[]
    examples=[]
    with ProcessPoolExecutor(workers) as pool:
        for j,(rows,samples) in enumerate(pool.map(execute,jobs)):
            data.extend(rows)
            examples.extend(samples)
            print(j+1,len(jobs),rows[0]["id"],flush=True)
    save_csv(out/"fights.csv",data)
    by_mob=defaultdict(list)
    for row in data:
        by_mob[row["roster"],row["id"],row["bot"]].append(row)
    per_monster=[]
    for (label,ident,bot),group in by_mob.items():
        first=group[0]
        per_monster.append(dict(roster=label,floor=first["floor"],id=ident,name=mob_names[ident],
                                tier=first["tier"],bot=bot,**summarize(group)))
    save_csv(out/"monsters.csv",per_monster)
    bosses=[r for r in per_monster if r["tier"] in ("수문장","최종 보스")]
    save_csv(out/"bosses.csv",bosses)
    routes=summarize_routes(data,count)
    save_csv(out/"runs.csv",routes)
    summary=dict(pairs=count,baseSeed=base_seed,bossesOnly=bosses_only,
                 encounters=len(data),timeouts=sum(r["outcome"]=="timeout" for r in data),
                 routes={key:dict(Counter(r[key] for r in routes)) for key in routes[0] if key!="run"})
    save_json(out/"summary.json",summary)
    save_json(out/"examples.json",examples)
    save_json(out/"rules.json",rules)
    additions = {}
    for mob in originals():
        reactions = []
        for reaction in mob["reactions"]:
            if reaction["when"] == "unguarded":
                index = max(range(len(mob["pattern"])), key=lambda i: mob["pattern"][i]["dmg"])
                reaction = dict(reaction, intent=dict(copyPatternIndex=index, answer=reaction["intent"]["answer"]))
            reactions.append(reaction)
        additions[mob["id"]] = dict(answers=[a["answer"] for a in mob["pattern"]], reactions=reactions)
    save_json(out/"pattern_additions.json",dict(version=1, additions=additions))
    print(json.dumps(summary,ensure_ascii=False,indent=2))

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--n",type=int,default=500)
    p.add_argument("--workers",type=int,default=3)
    p.add_argument("--seed",type=int,default=20300000)
    p.add_argument("--out",type=Path,default=HERE/"results")
    p.add_argument("--rules",type=Path,default=HERE/"rules.json")
    p.add_argument("--bosses-only",action="store_true")
    a=p.parse_args()
    benchmark(a.n,a.workers,a.seed,a.out,read(a.rules),a.bosses_only)
