"""Stage 10 single-file mobile regression check (Python Playwright + Chromium).

python3 scripts/qa-stage10-ui.py dist/Gemchan-Stage10-UI.html --out /tmp/qa10
--from-fixture isolates the map, event and swarm using the original run's
pre-node saves. --swarm-only replays just the final pre-node save. Both modes
start new battles through the UI and stop after sampling the requested states.
Only the test browser's storage is used. No DOM elements or enemies are added.
"""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil

from playwright.sync_api import sync_playwright


VIEWPORTS = [(360, 800), (390, 844), (412, 915)]
FIXTURES = Path(__file__).resolve().parents[1] / "tests/fixtures/stage10-ui"
URL = "http://127.0.0.1/"
SAVE = "gemchan_labyrinth_save_v10"

# Compare actual hit boxes. Clip at the scrolling main area's boundaries so a
# button scrolled behind the bottom tabs is not mistaken for a visible overlap.
LAYOUT = """() => {
  const layer = document.querySelector('.fx-bg,.sheet-backdrop.open') || document
  const all = sel => [...layer.querySelectorAll(sel)].filter(el => el.checkVisibility())
  const main = document.querySelector('#main-view')
  const box = main.getBoundingClientRect()
  const errors = [], ellipses = [], hits = []
  const name = e => e.id || [e.classList[0] || e.tagName, e.innerText?.trim().replaceAll('\\n',' ').slice(0, 16)].join(' ')
  const overflowX = Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth)
  if (overflowX) errors.push("page overflow +" + overflowX)
  const epsilon = 1
  for (const e of all('*:not(.sr-only)')) {
    const diff = e.scrollWidth - e.clientWidth
    if (!e.clientWidth || diff <= epsilon || e.closest('details:not([open]) .list-choices')) continue
    const css = getComputedStyle(e)
    if (css.textOverflow === 'ellipsis' && css.overflowX === 'hidden') ellipses.push(name(e))
    else errors.push('horizontal overflow ' + name(e) + ' +' + diff)
  }
  const combat = !!document.querySelector('.combat-wrap')
  const scroll = main.scrollHeight - main.clientHeight
  if (combat && (scroll > epsilon || main.scrollTop)) errors.push('combat scroll ' + scroll)
  for (const e of all('button,summary,[role=button],.ally-card,.swarm-unit')) {
    const r = e.getBoundingClientRect()
    const inside = main.contains(e)
    const top = Math.max(r.top, inside ? box.top : 0)
    const bottom = Math.min(r.bottom, inside ? box.bottom : innerHeight)
    if (r.left < -epsilon || r.right > innerWidth + epsilon) errors.push('off screen ' + name(e))
    if (combat && r.height - (bottom-top) > epsilon) errors.push('combat clipped ' + name(e))
    if (bottom-top <= epsilon || !r.width) continue
    for (const [other, rect, t, b] of hits) {
      if (other.contains(e) || e.contains(other)) continue
      if (Math.min(bottom, b) - Math.max(top, t) > epsilon &&
          Math.min(r.right, rect.right) - Math.max(r.left, rect.left) > epsilon)
        errors.push('overlap ' + name(other) + ' / ' + name(e))
    }
    hits.push([e, r, top, bottom])
    if (e.matches('button:enabled,summary,[role=button]') && bottom-top >= 8 &&
        !e.contains(document.elementFromPoint(r.left + r.width/2, (top + bottom)/2)))
      errors.push('covered ' + name(e))
  }
  return {viewport:[innerWidth,innerHeight], overflowX, hits:hits.length, scroll, ellipses, errors}
}"""


def require(test, message):
    if not test:
        raise AssertionError(message)


def run(browser, html, out, size, from_fixture, swarm_only=False):
    width, height = size
    folder = out / f"{width}x{height}"
    folder.mkdir(parents=True, exist_ok=True)
    page = browser.new_page(viewport=dict(width=width, height=height), is_mobile=True, reduced_motion="reduce",
                            has_touch=True, locale="ko-KR", service_workers="block")
    page.set_default_timeout(10000)
    page.set_default_navigation_timeout(30000)
    errors, checks, actions, console = [], [], [], []
    result = dict(errors=errors, checks=checks, actions=actions, console=console, battles={}, warnings=[])

    def intercept(route):
        # Fulfil only this file in memory on a stable local origin for localStorage.
        if route.request.url == URL:
            route.fulfill(body=html, content_type="text/html; charset=utf-8")
        else:
            errors.append(f"Unexpected request {route.request.url[:100]}")
            route.abort()

    def on_console(message):
        console.append([message.type, message.text])
        if message.type == "error":
            errors.append(f"console.error {message.text}")

    def tap(selector):
        actions.append(selector)
        page.locator(selector).tap()

    def save():
        return page.evaluate(f"JSON.parse(localStorage.{SAVE})")

    def restore(name):
        data = json.loads((FIXTURES / f"{name}.json").read_text(encoding="utf-8"))
        # All three saves precede the node, so no earlier battle stats or
        # patterns can survive a balance change in the HTML under test.
        run = data[SAVE]["run"]
        require(run["phase"] == "chooseNode" and run["battle"] is None and run["pending"] is None,
                f"{name}: expected an idle map")
        actions.append(f"restore {name}")
        page.evaluate("""data => {
            for (const [key, value] of Object.entries(data)) localStorage.setItem(key, JSON.stringify(value))
        }""", data)
        page.reload()
        page.wait_for_selector("#node-map")
        require(save()["run"] == run, f"{name}: map did not restore")

    def check(label, screenshot=True, **info):
        if screenshot:
            page.screenshot(path=folder / f"{label}.png", animations="disabled")
        layout = page.evaluate(LAYOUT)
        if tuple(layout["viewport"]) != size:
            layout["errors"].append(f"unexpected viewport {layout['viewport']}")
        errors.extend(f"{label}: {error}" for error in layout["errors"])
        checks.append(dict(label=label, screenshot=screenshot, **layout, **info))

    def equipment(view):
        tap("#nav-" + view)
        for hero in ("gptchan", "gemchan"):
            tap(f'.hero-tab[data-hero="{hero}"]')
            active = page.locator('.hero-tab.active[aria-selected="true"]').get_attribute("data-hero")
            member = next(m for m in save()["party"] if m["id"] == hero)
            slots = page.locator(".slot-tile").evaluate_all(
                "els => Object.fromEntries(els.map(e => [e.dataset.eqSlot, e.dataset.gearUid || null]))")
            require(active == hero and slots == member["equipped"], f"{view}: {hero} gear mismatch {slots}")
            check(f"{view}-{hero}", hero=active, slots=slots)

    def swarm_opening(battle):
        # Against the harder opening, protect GP through the first two hits.
        # In R2 and R4, mark with bolt so bash slows the enemy and sets up
        # a breach for Gem's burst. Extra AP can repeat the second skill.
        actor = battle["actor"]
        unit = battle["unit"][actor]
        opening = {
            (1, "gemchan"): ("blade", "shield"),
            (1, "gptchan"): ("gp_wall", "gp_call"),
            (2, "gemchan"): ("bolt", "blade"),
            (2, "gptchan"): ("gp_bash", "gp_bash"),
            (4, "gemchan"): ("blade", "bolt"),
            (4, "gptchan"): ("gp_bash", "gp_bash"),
        }
        sequence = opening.get((battle["round"], actor))
        if not sequence:
            return False
        skill = sequence[min(1, unit["castCount"])]
        selector = f'[data-skill-id="{skill}"]:enabled'
        if not page.locator(selector).count():
            return False
        if battle["round"] == 1 and skill == "blade" and page.locator(".blood-toggle:enabled").count():
            tap(".blood-toggle")
        tap(selector)
        if skill in ("shield", "gp_wall") and page.locator('[data-action="battle-target"]').count():
            check("swarm-target-" + actor)
            tap('[data-action="battle-target"][data-target="gptchan"]')
        return True

    def attack():
        # Use only the visible skill forecasts. Favor an immediate break,
        # then a counter, then damage per AP. Both bolt and bash build marks.
        skill = page.locator(".skill-card:enabled:has(.atk),.skill-card:enabled:has(.brk)").evaluate_all(
            r"""cards => {
                const score = card => {
                    const ap = Number(card.querySelector('.skill-cost').innerText.match(/AP(\d+)/)?.[1])
                    const damage = Number(card.querySelector('.skill-big').innerText)
                    return (card.querySelector('.break') ? 200 : 0)
                        + (card.querySelector('.counter') ? 15 : 0) + damage / Math.max(1, ap || 1)
                }
                return cards.sort((a,b) => score(b)-score(a))[0]?.dataset.skillId
            }""")
        tap(f'[data-skill-id="{skill}"]' if skill else '[data-action="battle-hold"]')

    def fight(node, name):
        tap(f'.map-node.available[data-node-id="{node}"]')
        pending = save()["run"]
        require(pending["phase"] == "chooseOption" and pending["battle"] is None,
                f"{name}: expected a fresh battle offer")
        check(name + "-entry")
        tap('[data-choice="fight"]')
        seen = set()
        counts = []
        summary = result["battles"][name] = dict(node=node, unitsSeen=counts)
        for i in range(48):
            run = save()["run"]
            if not run:
                require("패배" in page.locator("#modal-title").inner_text(), f"{name}: unexpected return")
                summary["outcome"] = "loss"
                check(name + "-loss")
                break
            battle = run["battle"]
            if not battle:
                require(run["receipts"][run["id"] + "/" + node]["outcome"] == "win", f"{name}: no win")
                summary["outcome"] = "win"
                break
            enemy, actor = battle["enemy"], battle["actor"]
            if not i:
                summary.update(enemy=enemy["id"], maxHp=enemy["maxHp"], firstIntent=battle["intent"]["snapshot"]["displayName"])
                defend = name == "swarm" and battle["intent"]["target"] == "threat"
            wave = enemy.get("wave")
            allies = page.locator(".ally-card:visible").evaluate_all("els => els.map(e => e.dataset.hero)")
            require(sorted(allies) == ["gemchan", "gptchan"], "expected both heroes")
            require(page.locator(".skill-card:visible").count() == 4, "expected 4 skills")
            require(page.locator(".combat-wrap").get_attribute("data-actor") == actor, "wrong actor")
            units = wave.get("units", 1) if wave else 1
            if not counts or counts[-1] != units:
                counts.append(units)
            markers = page.locator(".swarm-unit:visible").evaluate_all(
                "els => els.map(e => [e.dataset.active, Number(e.dataset.hp), Number(e.dataset.max)])")
            if name == "swarm":
                require(enemy["id"] == "rust_sentinel" and wave and wave["id"] == "wg_swarm_stack_collective",
                        "unexpected swarm fight")
                if len(markers) != 3:
                    msg = f"swarm: expected 3 visible unit markers, got {len(markers)}"
                    if msg not in errors:
                        errors.append(msg)
                elif not (all(hp is not None and cap and 0 <= hp <= cap and
                              flag == str(hp > 0).lower() for flag, hp, cap in markers)
                          and sum(flag == "true" for flag, _, _ in markers) == units
                          and sum(hp for _, hp, _ in markers) == enemy["hp"]
                          and sum(cap for _, _, cap in markers) == enemy["maxHp"]):
                    errors.append(f"swarm action {i}: unit HP or status out of sync {markers}")
            else:
                require(not wave and page.locator(".enemy-card:visible").count() == 1, "expected single enemy")
            label = f"{name}-{units}-{actor}"
            check(label, label not in seen, actor=actor, enemy=enemy["id"], hp=enemy["hp"],
                  units=units, markers=markers, allies=allies)
            seen.add(label)
            if from_fixture or swarm_only:
                if (name == "single" and (len(seen) == 2 or i >= 4)) or (name == "swarm" and units == 1):
                    summary["outcome"] = "sampled"
                    break
            if not (defend and swarm_opening(battle)):
                attack()
        else:
            raise AssertionError(f"{name}: 48-action limit")
        if not seen:
            errors.append(f"{name}: no playable turn")
            return summary["outcome"]
        if name == "swarm":
            require(counts[0] == 3, f"expected three initial swarm units, got {counts[0]}")
            if counts != [3, 2, 1]:
                result["warnings"].append(f"swarm: observed only {counts}, outcome {summary['outcome']}")
        if summary["outcome"] != "win":
            return summary["outcome"]
        # The reward / level-up dialogs block the map and ignore taps for 350 ms.
        for n in range(4):
            if not page.locator(".fx-bg").count():
                break
            dialog = page.locator(".fx-bg").element_handle()
            check(f"{name}-reward-{n}")
            page.wait_for_timeout(360)
            tap(".fx-bg .fx-ok")
            page.wait_for_function("el => !el.isConnected", arg=dialog)
        require(not page.locator(".fx-bg").count(), "reward dialog remained open")
        check(name + "-win")
        return "win"

    def explore():
        check("town")
        equipment("workshop")
        equipment("inventory")
        tap("#nav-town")
        if from_fixture:
            restore("b1f-85")
        else:
            # Control only the next map seed. Combat uses the game's own seeded RNG.
            page.evaluate("""() => {
              const original = crypto.getRandomValues
              crypto.getRandomValues = function (a) {
                if (!(a instanceof Uint32Array) || a.length !== 1) return original.call(this, a)
                delete crypto.getRandomValues
                return a.fill(85)
              }
            }""")
            tap("#btn-hub-sortie")
        require(save()["run"]["graph"]["seed"] == 85, "wrong B1F seed")
        check("map")
        tap('[data-action="run-map-toggle"]')
        require(page.locator(".map-node").count() == 26, "expected full B1F map")
        check("map-full")
        tap('[data-action="run-map-toggle"]')
        outcome = fight("B1F/1/1/1", "single")
        if from_fixture or outcome != "win":
            restore("b1f-85-won")
        tap('.map-node.available[data-node-id="B1F/1/2/1"]')
        require(save()["run"]["pending"]["event"]["id"] == "relay_gate", "wrong event")
        require(page.locator(".event-scene").inner_text() and page.locator(".hero-choice").count() == 2,
                "missing event text or hero choices")
        check("event")
        tap('[data-choice="crawl"]')
        require(save()["run"]["phase"] == "chooseNode", "event did not resolve")
        check("event-result")

    page.route("**/*", intercept)
    page.on("pageerror", lambda err: errors.append(f"pageerror {err}"))
    page.on("console", on_console)
    try:
        page.goto(URL)
        page.wait_for_selector("#btn-hub-sortie")
        if not swarm_only:
            explore()
        if from_fixture or swarm_only:
            restore("b1f-85-pre-swarm")
            check("swarm-map")
        fight("B1F/1/3/0", "swarm")
    except Exception as exc:
        errors.append(f"after {actions[-1:]}: {type(exc).__name__}: {exc}")
        if not page.is_closed():
            page.screenshot(path=folder / "error.png", animations="disabled")
    finally:
        page.context.close()
    print(folder.name, f"{len(checks)} checks", f"{len(errors)} errors", *result["warnings"], *errors[:4], flush=True)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("html", type=Path)
    parser.add_argument("--out", type=Path, default=Path("/tmp/qa-stage10-ui"))
    parser.add_argument("--from-fixture", action="store_true", help="sample independent battles from clean map saves")
    parser.add_argument("--swarm-only", action="store_true", help="start at the map before the elite node")
    args = parser.parse_args()
    html = args.html.read_bytes()
    results = {}
    with sync_playwright() as playwright:
        with playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH") or shutil.which("chromium")) as browser:
            report = dict(file=args.html.name, sha256=sha256(html).hexdigest(), chromium=browser.version,
                          seed=85, fromFixture=args.from_fixture or args.swarm_only, swarmOnly=args.swarm_only, results=results)
            for size in VIEWPORTS:
                results["%dx%d" % size] = run(browser, html, args.out, size, args.from_fixture, args.swarm_only)
                (args.out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(args.out / "report.json")
    return int(any(result["errors"] for result in results.values()))


if __name__ == "__main__":
    raise SystemExit(main())
