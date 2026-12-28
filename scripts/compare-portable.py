"""Compare two offline builds in isolated Chromium contexts.

python3 scripts/compare-portable.py old.html dist/Gemchan-Stage10-UI.html --out report.json

Only localStorage, the clock and the initial random stream are seeded. No game
internals or code injection points are required. Live saves are exchanged on
reload, including a turn in progress and a settled commission.
"""
import argparse
import json
import os
import shutil
from datetime import datetime, timezone
from functools import partial
from hashlib import sha256
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1/"
SAVE = "gemchan_labyrinth_save_v10"
UI = "gemchan_labyrinth_ui_v10"
ARCHIVE = Path(__file__).resolve().parents[1] / "tests/fixtures/stage10-ui/b1f-85.json"
FLOORS = [f"B{n}F" for n in range(1, 11)] + ["EX"]

# Keep randomness reproducible without altering the sequence of game actions.
SEED = """() => {
  let n = 85;
  const next = () => n = (Math.imul(1664525, n) + 1013904223) >>> 0;
  Math.random = () => next() / 4294967296;
  crypto.getRandomValues = a => {for (let i=0; i<a.length; i++) a[i] = next(); return a};
}"""

# Capture user-visible markup, hit targets, keyboard focus, scroll and storage.
# Comparing storage *strings* also detects a change in the save's wire format.
SNAPSHOT = """() => {
  const controls = [...document.querySelectorAll('button,summary,[role=button],input,textarea')];
  const main = document.querySelector('#main-view');
  return {
    dom: [...document.body.children].filter(e=>e.tagName !== 'SCRIPT').map(e=>e.outerHTML),
    controls: controls.filter(e=>e.checkVisibility()).map(e => {
      const {x,y,width,height}=e.getBoundingClientRect();
      return [x,y,width,height,e.value,e.checked,e.disabled,e===document.activeElement]
    }),
    viewport: [innerWidth,innerHeight],
    overflow: Math.max(0,document.documentElement.scrollWidth-innerWidth,
      document.body.scrollWidth-innerWidth,main.scrollWidth-main.clientWidth),
    scroll: [main.scrollTop,main.scrollHeight,main.clientHeight],
    dialogue: document.querySelector('#dialogue-strip').getBoundingClientRect().height,
    storage: {...localStorage}
  };
}"""


def require(ok, message):
    if not ok:
        raise AssertionError(message)


def fixture(town=False):
    """Reuse an archived, valid seed-85 graph and original equipment UIDs."""
    store = json.loads(ARCHIVE.read_text(encoding="utf-8"))
    state = store[SAVE]
    if town:
        state.update(inDungeon=False, run=None, expedition=None, exMaxDepth=3, metal=100, shards=2000)
        state.update({floor.lower() + "Cleared": True for floor in FLOORS[:-1]})
        state["townUpgrades"]["library"] = 5
        state["materials"] = dict.fromkeys(state["materials"], 10)
        store[UI].update(view="town", tab="town")
    else:
        # A strong, rested returning party. No enemy, reward or map is edited.
        for hero, hp, mp in zip(state["party"], [247, 332], [149, 105]):
            hero.update(lv=24, hp=hp, mp=mp)
        for item in state["inventoryGear"]:
            item["enhance"] = 6
    return {key: json.dumps(value, ensure_ascii=False) for key, value in store.items()}


class Comparison:
    def __init__(self, browser, files):
        self.pages, self.errors, self.checks = [], [], []
        for file in files:
            page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True,
                                    has_touch=True, reduced_motion="reduce", locale="ko-KR",
                                    service_workers="block")
            self.pages.append(page)
            page.set_default_timeout(6000)
            page.clock.set_fixed_time(datetime(2026, 1, 1, tzinfo=timezone.utc))
            page.add_init_script(f"({SEED})()")
            page.on("pageerror", lambda err: self.errors.append(str(err)))
            page.on("console", lambda msg: self.errors.append(msg.text) if msg.type == "error" else None)
            page.route("**/*", partial(self.route, file))
            page.goto(URL)
            page.wait_for_selector("#btn-hub-sortie")
        self.check("first-boot")

    def route(self, html, route):
        if route.request.url == URL:
            route.fulfill(body=html, content_type="text/html; charset=utf-8")
        else:
            self.errors.append("Unexpected request " + route.request.url[:100])
            route.abort()

    def tap(self, selector):
        for page in self.pages:
            page.locator(selector).tap()

    def load(self, stores, selector):
        for page, store in zip(self.pages, stores, strict=True):
            page.evaluate("""store => {
                localStorage.clear();
                for (const [k,v] of Object.entries(store)) localStorage.setItem(k,v)
            }""", store)
            page.reload()
            page.wait_for_selector(selector)

    def exchange_and_reload(self, selector, label):
        stores = [page.evaluate("() => ({...localStorage})") for page in self.pages]
        self.load(stores[::-1], selector)
        state = self.check(label)
        require(state == json.loads(stores[0][SAVE]), f"{label}: save changed during load")

    def check(self, label):
        left, right = [page.evaluate(SNAPSHOT) for page in self.pages]
        require(not self.errors, self.errors)
        for key in left:
            if left[key] != right[key]:
                a, b = [json.dumps(s[key], ensure_ascii=False, sort_keys=True) for s in (left, right)]
                pos = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
                area = slice(max(0, pos-45), pos+90)
                raise AssertionError(f"{label} {key} at {pos}: {a[area]!r} != {b[area]!r}")
        require(left["overflow"] == 0 and left["dialogue"] == 34, f"{label}: layout")
        self.checks.append(dict(label=label, viewport=left["viewport"], controls=len(left["controls"]),
                                digest=sha256(json.dumps(left, sort_keys=True).encode()).hexdigest()))
        return json.loads(left["storage"].get(SAVE, "null"))

    def sizes(self, label):
        for width in (360, 390, 412):
            for height in (700, 740, 780, 820):
                for page in self.pages:
                    page.set_viewport_size(dict(width=width, height=height))
                self.check(f"{label}-{width}x{height}")
        for page in self.pages:
            page.set_viewport_size(dict(width=390, height=844))

    def dismiss_rewards(self, label):
        for i in range(5):
            if not self.pages[0].locator(".fx-bg").count():
                return
            self.check(f"{label}-reward-{i}")
            # The game blocks dismissals for 350 ms. Wait for the specific card,
            # since the next reward may replace it immediately.
            self.pages[0].wait_for_timeout(390)
            for page in self.pages:
                dialog = page.query_selector(".fx-bg")
                page.locator(".fx-bg .fx-ok").tap()
                page.wait_for_function("el => !el.isConnected", arg=dialog)
        raise AssertionError(f"{label}: too many reward cards")

    def hunt(self):
        self.load([fixture()] * 2, "#node-map")
        self.sizes("map")
        self.tap('[data-order="pick"]')
        self.tap('#modal-choices button:has-text("위험종 토벌")')
        require(self.check("hunt")["run"]["job"]["id"] == "hunt", "wrong job")
        for row in range(1, 10):
            node = f"B1F/1/{row}/{int(row == 9)}"
            self.tap(f'.map-node.available[data-node-id="{node}"]')
            state = self.check(f"node-{row}")
            if row in (4, 6, 8):
                self.tap('[data-choice="skip"]')
            else:
                self.tap('[data-choice="fight"]')
                current = self.check(f"fight-{row}")
                if row == 1:
                    self.sizes("battle")
                for turn in range(30):
                    battle = current["run"]["battle"]
                    if not battle:
                        break
                    skill = "bolt" if battle["actor"] == "gemchan" else "gp_bash"
                    self.tap(f'.skill-card[data-skill-id="{skill}"]')
                    current = self.check(f"cast-{row}-{turn}-{skill}")
                    if row == 9 and turn == 1:
                        self.exchange_and_reload(".combat-wrap", "boss-resume")
                require(current["run"]["receipts"]["r1/" + node]["outcome"] == "win", f"lost {node}")
            self.dismiss_rewards(f"node-{row}")
            after = self.check(f"resolved-{row}")
            if row == 3:
                self.tap('[data-order="double"]')
                self.tap('#modal-choices button:has-text("두 배에 도전")')
                require(self.check("staked")["run"]["job"]["phase"] == "staked", "stake missing")
        require(after["run"]["phase"] == "floorClear" and after["run"]["job"]["phase"] == "double",
                "missing guardian victory or payment")
        # The guardian also drops one rivet, independently of the 2x commission.
        require(after["metal"] - state["metal"] == 6 and
                after["materials"]["outer_rivet"] - state["materials"]["outer_rivet"] == 3, "wrong reward")
        self.exchange_and_reload("#main-view > *", "guardian-paid")
        print("Guardian defeated, 2x paid once and reloaded", flush=True)

    def forge(self):
        self.load([fixture(town=True)] * 2, "#btn-hub-sortie")
        self.sizes("town")
        self.tap("#nav-workshop")
        self.tap('[data-sub="sets"]')
        self.sizes("forge")
        for floor in FLOORS:
            self.tap('[data-action="set-list"]')
            self.tap(f'#modal-choices button:has-text("{floor} ·")')
            require(self.pages[0].inner_text(".set-picker .s-pill") == floor, f"wrong forge {floor}")
            for part in ("weapon", "armor", "acc"):
                self.tap(f'[data-action="set-part"][data-slot="{part}"]')
                for prefix in ("sharp", "swift", "sturdy", "lucid"):
                    self.tap(f'[data-prefix="{prefix}"]')
                    self.check(f"recipe-{floor}-{part}-{prefix}")
                    require(self.pages[0].is_enabled('[data-action="set-make"]'), f"locked {floor}")
        print("132 recipe selections compared", flush=True)

    def practice(self):
        self.load([fixture(town=True)] * 2, "#btn-hub-sortie")
        self.tap("#fac-library")
        self.tap('[data-sub="decode"]')
        initial = self.check("library")
        self.tap('[data-action="practice-arena"]')
        self.tap('#modal-choices button:has-text("B1F")')
        self.tap("#modal-choices button:first-child")
        self.tap('#modal-choices button:has-text("모의전 시작")')
        campaign = self.check("practice-paid")
        require(campaign["shards"] < initial["shards"] and not campaign["run"], "missing practice fee")
        skill = self.pages[0].locator(".combat-wrap").get_attribute("data-actor")
        self.tap('[data-skill-id="bolt"]' if skill == "gemchan" else '[data-skill-id="gp_bash"]')
        require(self.check("practice-hit") == campaign, "practice changed campaign")
        self.tap('[data-action="battle-flee"]')
        require(self.check("practice-exit") == campaign, "practice exit changed campaign")
        self.tap('[data-view="system"]')
        self.check("system")
        self.tap('[data-action="import-save"]')
        self.tap('#modal-choices button:has-text("불러온다")')
        require(self.check("import") == campaign, "import changed campaign")
        require(self.pages[0].evaluate("!!localStorage.gemchan_before_import"), "missing import backup")
        self.exchange_and_reload("#main-view > *", "import-reload")
        print("Practice isolated, save imported and reloaded", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old", type=Path)
    parser.add_argument("new", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    files = [file.read_bytes() for file in (args.old, args.new)]
    with sync_playwright() as pw:
        with pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH") or shutil.which("chromium")) as browser:
            test = Comparison(browser, files)
            test.practice()
            test.hunt()
            test.forge()
            report = dict(chromium=browser.version, builds=[sha256(file).hexdigest() for file in files],
                          errors=test.errors, checks=test.checks)
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_text(json.dumps(report, indent=2), encoding="utf-8")
            print(f"{len(test.checks)} equivalent checkpoints, {args.out}")


if __name__ == "__main__":
    main()
