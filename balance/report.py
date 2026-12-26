"""Generate a portable HTML report with no external dependencies."""
import json
import html
from verify import rows
from simulate import read,HERE,SKILLS,ANSWERS

def escape(v):
    return html.escape(str(v),quote=True)

def pct(n,d):
    return f'{100*n/d:.1f}%'

def td(*values):
    return ''.join(f'<td>{escape(x)}</td>' for x in values)

def render(out):
    info=read(out/'summary.json')
    rules=read(out/'rules.json')
    bosses=rows(out/'bosses.csv')
    traces=read(out/'examples.json')
    n=info['pairs']
    def skill_name(s):
        return SKILLS[s]['name']
    def detail(sample):
        body=''
        for t in sample['trace']:
            intent=t["intent"].split(' (')[0]
            act=' → '.join(skill_name(a) for a in t["actions"]) or "대기"
            gauge=str(t["posture"][1])+(" · 붕괴" if t['broken'] else '')
            body+='<tr>'+td(t['turn'],intent,skill_name(ANSWERS[t['answer']]),act,
                            t["spent"],gauge,t["hp"][1],t["enemy"][1])+'</tr>'
        return f'''<div class="scroll"><table class="trace">
        <thead><tr><th>턴</th><th>예고</th><th>정답</th><th>행동 순서</th>
        <th>AP</th><th>자세</th><th>내 HP</th><th>적 HP</th></tr></thead>
        <tbody>{body}</tbody></table></div>'''
    def view(key):
        strat=[r for r in bosses if r['roster']==key and r['bot']=='strategy']
        other=[r for r in bosses if r['roster']==key and r['bot']=='blade']
        routes=info['routes']
        n2=routes[key+'_blade_bossStop'].get('B2F',0)
        success=routes[key+'_strategy_bossStop'].get('clear',0)
        all_ten=routes[key+'_strategy_all10InWindow'].get('1',0)
        inside=sum(int(s['in8to12']) for s in strat)
        body=''
        details=''
        for i,(s,spam) in enumerate(zip(strat,other)):
            hist={int(k):v for k,v in json.loads(s['winHistogram']).items()}
            cells=''
            for lo,hi in [(1,7),(8,8),(9,9),(10,10),(11,11),(12,12),(13,30)]:
                count=sum(hist.get(t,0) for t in range(lo,hi+1))
                color='19, 124, 102' if 8<=lo<=12 else '205, 90, 36'
                fg='white' if count/n>.50 else '#162e37' if count else '#9aa6a9'
                alpha=0 if not count else 0.10+.9*(count/n)**.64
                cells+=f'<td class="cell" style="background:rgba({color},{alpha:.3f});color:{fg}" title="{count}전 · {pct(count,n)}">{count or "·"}</td>'
            f=s['floor']
            body+=f'''<tr><th scope="row">{f}</th><td class="name">{escape(s['name'])}</td>
              {td(spam['wins'],s['wins'],format(float(s['meanWinTurns']),'.2f'))}
              {cells}<td><b>{pct(int(s['in8to12']),n)}</b></td><td>×{rules["counterPower"][i]:.2f}</td></tr>'''
            sample=next(t for t in traces if t['result']['id']==s['id'] and t['result']['bot']=='strategy')
            details+=f'''<details><summary>{f} &nbsp; {escape(s["name"])} <small>시드 {sample['result']['seed']} · {sample['result']['turns']}턴</small></summary>{detail(sample)}</details>'''
        return f'''<div class="metrics">
          <div>연타 봇 첫 패배가 B2F<strong>{n2}<small> / {n}판</small></strong></div>
          <div>전략 봇 보스 10종 완주<strong>{success}<small> / {n}판</small></strong></div>
          <div>8~12턴에 이긴 보스전<strong>{pct(inside,n*10)}</strong></div>
          <div>10전 모두 8~12턴 승리<strong>{all_ten}<small> / {n}판</small></strong></div>
        </div>
        <section><h2>층별 승수와 전략 봇의 승리 턴 분포</h2>
        <p class="note">각 보스에 봇별 {n}전씩 배정했다. 첫 패배 이후의 층도 따로 측정했다. 초록색은 목표 범위, 주황색은 범위 밖의 전투 수다.</p>
        <div class="scroll"><table class="heat"><thead><tr><th>층</th><th class="name">보스</th>
        <th>연타 승</th><th>전략 승</th><th>평균 턴</th><th>≤7</th><th>8</th><th>9</th><th>10</th><th>11</th><th>12</th><th>≥13</th><th>목표 달성</th><th>정답 위력</th>
        </tr></thead><tbody>{body}</tbody></table></div>
        <p class="note">평균 턴은 승리 기준이다. 목표 달성률은 8~12턴 승수를 전체 시도 수로 나눈 값이다. 정답 위력은 정답 공격과 그 뒤에 이어지는 같은 턴의 공격에 적용한다.</p></section>
        <section><h2>전투에 적용한 수치</h2>
        <p><b>자세와 정답</b> &nbsp; 명중한 공격은 AP당 {rules["perAttackAP"]}점, 첫 정답은 {rules["correctBonus"]}점을 더한다. 보스 자세 100에서 예고를 취소하고 MP {rules["breakMP"]}을 회복한다. 다음 한 턴 공격 위력은 {rules["breakPower"]}배다. 정답을 맞히면 예고의 기본 공격 수치는 {rules["counterDamageTaken"]:.0%}가 된다.</p>
        <p><b>반복 피로</b> &nbsp; 같은 스킬의 공격 위력과 자세 피해는 {" → ".join(f"{v:.0%}" for v in rules["repeatPower"])} 순으로 줄어든다. 방어는 피로를 쌓거나 지우지 않는다. B1F는 피로 하한 {rules["tutorialRepeatFloor"]:.0%}, 보스 대상 공격 위력 {rules["tutorialBossGuard"]:.0%}를 적용한다.</p>
        <p><b>반응형 AI</b> &nbsp; 직전 행동과 현재 상태를 읽고 우선순위가 높은 반응을 하나만 예고한다. 반응은 기본 패턴 사이에 끼어들고 고유 대기 시간이 지나야 다시 나올 수 있다.</p></section>
        <section><h2>전략 봇의 첫 번째 판</h2><p class="note">층을 펼치면 정답과 시전 순서, 붕괴 직전의 자세 수치와 턴 종료 후 HP를 확인할 수 있다. 자세가 100에 도달하면 전투가 계속되는 경우 그 턴의 예고를 취소한다.</p>{details}</section>'''
    template="""<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>젬쨩의 미궁도시 · 보스 전투 500판</title>
<style>
*{box-sizing:border-box}body{background:#f4f6f5;margin:0 auto;max-width:1240px;padding:36px 28px;color:#183540;font:15px/1.63 system-ui,'Malgun Gothic',sans-serif;word-break:keep-all}
header{padding:29px 34px;background:#153845;color:#fff;border-radius:14px}header b{letter-spacing:1px;color:#8ee5c4;font-size:13px}
h1{font-size:clamp(24px,3.8vw,38px);letter-spacing:-1.5px;margin:5px 0}header p{color:#c5dde3;margin:4px 0 0}
h2{font-size:20px;margin:0 0 8px;letter-spacing:-.6px}section,.metrics{background:white;border:1px solid #dce6e4;border-radius:12px;padding:22px 24px;margin:15px 0}
.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;color:#46626a;font-weight:550;font-size:14px}
strong{display:block;color:#0e7663;font-size:30px;letter-spacing:-1px;margin-top:5px}strong small{letter-spacing:0}
small{color:#6b8088;font-weight:450;font-size:13px}.note,footer{font-size:14px;color:#48636b;margin:8px 0 14px}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13px;white-space:nowrap;text-align:center;font-variant-numeric:tabular-nums}
th,td{padding:12px 8px;border-bottom:1px solid #e5ecec}thead{background:#eff5f5;color:#3c5b67}
.name{text-align:left}.cell{min-width:44px;border:3px solid white;font-weight:600}tbody tr:hover{background:#f1faf8}
details{border-top:1px solid #dce6e4;padding:9px 0}summary{font-weight:610;cursor:pointer}summary small{margin-left:10px}.trace{margin-top:12px}
nav{display:flex;gap:6px;margin:22px 0 0}label{cursor:pointer;background:#e2ebeb;padding:10px 22px;border-radius:9px;font-weight:600}
input{position:absolute;opacity:0}#a:checked~nav label[for=a],#b:checked~nav label[for=b]{background:#0f7866;color:white}
#a:focus-visible~nav label[for=a],#b:focus-visible~nav label[for=b]{outline:3px solid #4587de}
#a:checked~.new,#b:checked~.original{display:none}footer{line-height:1.8}
@media(max-width:800px){body{padding:12px}.metrics{grid-template-columns:1fr 1fr}section,header,.metrics{padding:16px}strong{font-size:25px}}
@media print{body{padding:0}nav,details{display:none}body .new,body .original{display:block!important}.cell{print-color-adjust:exact}table{font-size:9px}th,td{padding:4px}.cell{min-width:23px}.metrics{grid-template-columns:repeat(4,1fr)}section,.metrics{break-inside:avoid}}
</style>
<header><b>젬쨩의 미궁도시 &nbsp; / &nbsp; B1F ~ B10F</b><h1>마력 칼날 연타와 예고 대응의 차이</h1>
<p>턴당 최대 2 AP · 스킬 4개 · 동일 장비와 전투 시드 · 보스별 500쌍</p></header>
<input id="a" type="radio" name="roster" checked><input id="b" type="radio" name="roster">
<nav><label for="a">기존 보스 10종</label><label for="b">신규 보스 10종</label></nav>
<div class="original">%%A%%</div><div class="new">%%B%%</div>
<footer><b>실험 범위</b> &nbsp; 원본 엔진과 층 데이터를 사용해 새 규칙을 적용했다. 각 전투는 지정된 층의 빌드와 최대 HP·MP로 시작한다. 완주는 같은 판 번호로 10개 보스를 전부 이긴 경우다. 지도 이동과 전투 사이 자원 소모, 장비 획득 과정은 제외했다. 전략 봇은 공개된 정답을 알고 있다. 이 결과만으로 실제 플레이어의 승률을 추정할 수 없다.</footer></html>"""
    (out.parent/"report.html").write_text(template.replace("%%A%%",view("original")).replace("%%B%%",view("new")),encoding="utf8")

if __name__=="__main__":
    render(HERE/"results")
