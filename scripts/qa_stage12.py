"""Exercise the Stage 12 workshop, party equipment, orders and two event outcomes."""


def check_expedition(page, key, save, tap, check, require, restore):
    original = page.evaluate("() => ({...localStorage})")

    def load(state):
        page.evaluate("([key,s])=>localStorage.setItem(key,JSON.stringify(s))", [key, state])
        page.reload()

    def pick(label):
        tap(f'#modal-choices button:has-text("{label}")')

    def acknowledge():
        page.wait_for_selector(".fx-bg")
        page.wait_for_timeout(380)
        tap(".fx-bg .fx-ok")
        page.wait_for_selector(".fx-bg", state="detached")

    state = save()
    stock = save()
    stock.update(gold=2000, shards=2000)
    load(stock)
    tap("#nav-workshop")
    panel = page.locator("#work-card .growth-panel")
    require("마력탄" in panel.inner_text() and "22 → 23" in panel.inner_text(), "missing first upgrade")
    check("growth-first")
    for step in range(5):
        if step == 4:
            require("이번 강화에 포함" in panel.inner_text(), "missing +5 reward")
            check("growth-milestone")
        tap(f'[data-action="enhance-gear"][data-expected-level="{step}"]')
        require(save()["inventoryGear"][0]["enhance"] == step + 1, "upgrade failed")
    require("출력 +3" in page.locator(".dialogue-text").inner_text(), "upgrade gain not announced")
    check("growth-earned")
    tap('.hero-tab[data-hero="gptchan"]')
    tap('.slot-tile[data-eq-slot="armor"]')
    require("위력 100 피격" in panel.inner_text() and "교차 방벽" in panel.inner_text(),
            "missing armour comparison")
    check("growth-armour")
    state.update(shards=54, metal=3)
    state["materials"]["outer_rivet"] = 3
    load(state)
    tap("#nav-workshop")
    tap('button[data-sub="sets"]')
    check("sets-forge")
    require("출력+10" in page.locator('#set-forge [data-slot="weapon"]').inner_text(), "grade missing on recipe")
    tap('[data-action="set-list"]')
    require(page.locator("#modal-choices button").count() == 11, "incomplete set catalogue")
    check("sets-catalogue")
    pick("무한 나선")
    require(page.locator('[data-action="set-make"]').is_disabled(), "EX recipe unlocked before EX")
    check("sets-locked")
    tap('[data-action="set-list"]')
    pick("황동 척후대")
    items = []
    for slot, prefix in (("weapon", "swift"), ("armor", "sturdy"), ("acc", "lucid")):
        tap(f'[data-action="set-part"][data-slot="{slot}"]')
        tap(f'[data-prefix="{prefix}"]')
        tap('[data-action="set-make"]')
        if not items:
            check("sets-confirm")
        pick("제작 확정")
        acknowledge()
        item = save()["inventoryGear"][-1]
        require(item["id"] == "exp_sentry_" + slot and item["affixId"] == prefix, f"wrong recipe {item}")
        items.append(item["uid"])
    state = save()
    require(state["materials"]["outer_rivet"] == state["shards"] == state["metal"] == 0, "wrong price")
    check("sets-ready")
    tap('[data-action="set-prize"]')
    require(save()["bookmarks"] == state["bookmarks"] + 2 and save()["catalysts"] == state["catalysts"] + 1,
            "missing collection reward")
    require(page.locator('[data-action="set-prize"]').is_disabled(), "duplicate collection reward")
    tap("#nav-inventory")
    tap('.hero-tab[data-hero="gptchan"]')
    for uid in items[:2]:
        tap(f'[data-inspect-key="gear:{uid}"]')
        if uid == items[1]:
            require("교차 방벽" in page.locator("#item-inspect .growth-combat").inner_text(), "no combat change")
            note = page.locator("#item-inspect .set-note")
            require("장착 시 발동" in note.inner_text(), "set projection missing")
            note.scroll_into_view_if_needed()
            check("sets-comparison")
            tap('[data-inspect-tab="stats"]')
            require("등급 +3" in page.locator("#item-inspect").inner_text(), "grade missing in stat breakdown")
            check("growth-grade")
            tap('[data-inspect-tab="summary"]')
        tap('#item-inspect [data-action="equip-gear"]')
    tap("#nav-workshop")
    tap('button[data-sub="sets"]')
    require("지피쨩 적용 중" in page.locator("#set-forge").inner_text(), "set bonus not active")
    check("sets-active")
    tap('#set-forge [data-action="codex-jump-floor"]')
    require(page.locator("#node-map").count() == 0 and save().get("run") is None, "forge started a run")
    check("sets-sortie")

    restore("b1f-85")
    revisit = save()
    revisit["b1fCleared"] = True
    weapon = revisit["party"][0]["equipped"]["weapon"]
    next(g for g in revisit["inventoryGear"] if g["uid"] == weapon)["enhance"] = 6
    load(revisit)
    page.wait_for_selector("#node-map")
    require("젬쨩 +90%" in page.locator(".order-strip.ready").inner_text(), "revisit bonus missing")
    check("revisit-map")
    restore("b1f-85")
    tap('[data-order="pick"]')
    check("orders-menu")
    pick("현장 조사")
    job = save()["run"]["job"]
    require(job == {"id": "survey", "phase": "active"}, "order not accepted")
    check("orders-active")
    for event, choice in (("failing_arch", "vault"), ("rubble_watch", "decode")):
        restore("b1f-85-won")
        state = save()
        state["run"]["job"] = job
        state["run"]["graph"]["nodes"]["B1F/1/2/1"]["eventId"] = event
        load(state)
        tap('.map-node.available[data-node-id="B1F/1/2/1"]')
        selector = f'[data-choice="{choice}"]'
        if choice == "vault":
            require("황동 리벳" in page.locator(selector).inner_text(), "salvage not shown")
            check("orders-salvage")
        tap(selector)
        if choice == "vault":
            require(save()["materials"]["outer_rivet"] == 0 and not page.locator("[data-order=bank]").count(),
                    "failed check granted a prize")
        else:
            acknowledge()
            ready = save()
            check("orders-earned")
            tap('[data-order="double"]')
            check("orders-stake")
            pick("지금 수령")
            require(save()["run"]["job"]["phase"] == "banked" and save()["materials"]["outer_rivet"] == 1,
                    "order payment failed")
            load(ready)
            tap('[data-order="double"]')
            pick("두 배에 도전")
            tap('[data-action="run-return"]')
            require("보상을 잃어" in page.locator("#modal-body").inner_text(), "stake lost silently")
            check("orders-retreat")
            pick("계속 탐험한다")
            tap('.map-node.available[data-node-id="B1F/1/3/0"]')
            tap('[data-choice="fight"]')
            tap('[data-action="battle-flee"]')
            require("황동 리벳 ×2" in page.locator("#modal-body").inner_text(), "missing forfeit warning")
            check("orders-flee")
            pick("도주한다")
            require("미수령 의뢰 보상" in page.locator("#modal-body").inner_text(), "missing loss receipt")
            require(save().get("run") is None and save()["materials"]["outer_rivet"] == 0, "paid after fleeing")
    page.evaluate("""store => {
      localStorage.clear()
      for (const [k,v] of Object.entries(store)) localStorage.setItem(k,v)
    }""", original)
    page.reload()
    page.wait_for_selector("#btn-hub-sortie")
