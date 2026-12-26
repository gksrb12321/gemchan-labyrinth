"""Finite, paired-seed calibration on both the supplied and the new bosses."""
import argparse
import json
from concurrent.futures import ProcessPoolExecutor
from statistics import mean
from simulate import Engine, originals, new_monsters, is_boss, fight, HERE, RULES

TRAIN = 120000
# Parameter bundles, not a claim to find a continuous global optimum.
GLOBAL = [
    # answer posture, residual attack, exposed power, break MP, penalties from 2nd cast
    (23, .55, 1.65, 8, [.82,.65,.5]),
    (19, .65, 1.45, 5, [.9,.8,.7]),
    (27, .60, 1.50, 6, [.8,.6,.4]),
    (24, .70, 1.40, 6, [.85,.70,.55]),
    (23, .70, 1.55, 8, [.8,.6,.4]),
    (25, .75, 1.50, 8, [.85,.65,.45]),
    (22, .60, 1.80, 5, [.8,.6,.4]),
    (25, .65, 1.65, 6, [.82,.65,.5])
]
BASE = dict(RULES, counterPower=[1,1.35,1.6,1.45,1.6,1.25,1.05,1.45,1.4,1.4],
            tutorialBossGuard=.55,tutorialRepeatFloor=.90)
def bundle(row):
    points, residual, exposed, mp, fatigue = row
    return dict(BASE,correctBonus=points,counterDamageTaken=residual,breakPower=exposed,
                breakMP=mp,repeatPower=[1]+fatigue)

def evaluate(job):
    n, candidates, count = job
    pair = [m for m in originals()+new_monsters() if is_boss(m) and m['floorId']==f'B{n}F']
    assert len(pair)==2
    output = []
    with Engine() as eng:
        for key,rule in candidates:
            # Weights are costs per encounter. A death is worse than missing the turn window.
            groups = []
            for m in pair:
                rows = [fight(eng,m,'strategy',TRAIN+n*1000+j,rule) for j in range(count)]
                win = [r['turns'] for r in rows if r['outcome']=='victory']
                outside = sum(not 8<=t<=12 for t in win)
                loss = ((count-len(win))*100+outside*12+sum(abs(t-10) for t in win))/count
                spam = None
                if n<=2:
                    spam = sum(fight(eng,m,'blade',TRAIN+n*1000+j,rule)['outcome']=='victory'
                               for j in range(count))
                    loss += 100*(count-spam if n==1 else spam)/count
                groups.append(dict(id=m['id'],wins=len(win),outside=outside,bladeWins=spam,
                                   mean=round(mean(win),3) if win else None,loss=loss))
            output.append(dict(candidate=key,floor=n,cost=mean(g['loss'] for g in groups),groups=groups))
    return output

def search(count,workers,destination):
    destination.mkdir(parents=True,exist_ok=True)
    with ProcessPoolExecutor(workers) as pool:
        candidates = [(i,bundle(row)) for i,row in enumerate(GLOBAL)]
        jobs = [(n,candidates,count) for n in range(1,11)]
        first = list(pool.map(evaluate,jobs))
        scores = [mean(f[i]['cost'] for f in first) for i in range(len(GLOBAL))]
        best = min(range(len(scores)),key=scores.__getitem__)
        rules = candidates[best][1]
        print("Global costs",scores,"best",best,flush=True)
        jobs = []
        for n in range(1,11):
            if n==1:
                cand = [(f'{guard}/{cap}', dict(rules,tutorialBossGuard=guard,tutorialRepeatFloor=cap))
                        for guard in [.5,.55,.6,.65] for cap in [.8,.85,.9]]
            else:
                cand = []
                for pc in range(100,181,5):
                    rate = rules['counterPower'].copy()
                    rate[n-1] = pc/100
                    cand.append((pc/100,dict(rules,counterPower=rate)))
            jobs.append((n,cand,count))
        second = list(pool.map(evaluate,jobs))
        result = dict(rules,counterPower=rules["counterPower"].copy())
        for idx,group in enumerate(second):
            selected = min(group,key=lambda g:g['cost'])
            if not idx:
                guard,cap = selected['candidate'].split('/')
                result.update(tutorialBossGuard=float(guard),tutorialRepeatFloor=float(cap))
            else:
                result['counterPower'][idx]=selected['candidate']
            print(selected,flush=True)
        details = dict(trainStart=TRAIN,seedsPerBoss=count,globalGrid=GLOBAL,initial=BASE,
                       globalCosts=scores,globalChoice=best,first=first,second=second,selected=result)
        for name,obj in [('search',details),('rules',result)]:
            (destination/f'{name}.json').write_text(json.dumps(obj,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--n',type=int,default=80)
    p.add_argument('--workers',type=int,default=3)
    p.add_argument('--out',type=type(HERE),default=HERE/'calibration')
    a=p.parse_args()
    search(a.n,a.workers,a.out)
