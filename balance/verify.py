"""Audit exported CSVs and independently replay all first-pair boss samples."""
import csv
from collections import defaultdict
from benchmark import summarize, summarize_routes
from simulate import Engine, HERE, RULES, read, originals, new_monsters, fight

def rows(path):
    with path.open(encoding="utf-8-sig",newline="") as f:
        return list(csv.DictReader(f))

def audit(out):
    summary=read(out/"summary.json")
    assert read(out/"rules.json")==RULES
    assert RULES==read(HERE/"calibration/search.json")["selected"]
    pairs=summary["pairs"]
    full=rows(out/"fights.csv")
    assert len(full)==summary["encounters"]==pairs*67*2
    mobs={m['id']:m for m in originals()+new_monsters()}
    by_mob=defaultdict(list)
    seeds=set()
    for r in full:
        for k in r:
            if k not in ("roster","bot","floor","tier","id","outcome"):
                r[k]=int(r[k])
        assert r["outcome"] in ("defeat","victory","timeout")
        assert (r["outcome"]=="victory")== (r["enemyHp"]==0)
        assert 0<=r["hp"]<=r["maxHp"] and 1<=r["turns"]<=30
        by_mob[r["id"],r["bot"]].append(r)
        seeds.add(r["seed"])
    assert len(by_mob)==2*67 and len(seeds)==pairs*67
    for m in mobs:
        left,right=by_mob[m,"blade"],by_mob[m,"strategy"]
        assert len(left)==len(right)==pairs
        for a,b in zip(left,right):
            assert all(a[k]==b[k] for k in ("run","seed","maxHp","maxMp","atk","id","tier","floor"))
    for r in rows(out/"monsters.csv")+rows(out/"bosses.csv"):
        stats=summarize(by_mob[r["id"],r["bot"]])
        assert all(r[k]==("" if v is None else str(v)) for k,v in stats.items())
    check=summarize_routes(full,pairs)
    assert rows(out/"runs.csv")==[{k:str(v) for k,v in r.items()} for r in check]
    samples=read(out/"examples.json")
    assert len(samples)==40
    with Engine() as eng:
        for sample in samples:
            data=sample["result"]
            trace=[]
            actual=fight(eng,mobs[data["id"]],data["bot"],data["seed"],trace=trace)
            assert trace==sample["trace"]
            assert all(data[k]==v for k,v in actual.items())
            assert data==by_mob[data["id"],data["bot"]][0]
    print(f'Verified {pairs} pairs, {len(full):,} encounters, {len(samples)} boss traces.')
if __name__=="__main__":
    audit(HERE/"results")
