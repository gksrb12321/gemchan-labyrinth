"""Mobile library flow for the Stage 10 QA harness, using isolated localStorage."""


def check_books(page, key, save, tap, check, require, stage=11):
    if stage == 12:
        pair = [("frost_tag", "서리 표식"), ("gp_pin", "쐐기 박기")]
    else:
        pair = [("chain_mark", "연쇄 표식"), ("gp_quake", "지반 강타")]
    prefix = "s12-" if stage == 12 else ""
    original = page.evaluate("() => ({...localStorage})")
    state = save()
    state.update(skillBooks=[skill for skill, _ in pair], selectedHero="gemchan")
    page.evaluate("([key,s])=>localStorage.setItem(key,JSON.stringify(s))", [key, state])
    page.reload()
    tap("#fac-library")
    for index, (hero, name) in enumerate([("gemchan", "젬쨩"), ("gptchan", "지피쨩")]):
        skill, title = pair[index]
        tap(f'.hero-tab[data-hero="{hero}"]')
        tap('[data-sub="decode"]')
        read = f'[data-action="use-skill-book"][data-skill-id="{skill}"]'
        require(name in page.locator(read).inner_text(), "wrong reader")
        require(page.locator('[data-action="use-skill-book"]').count() == 1, "other hero's book")
        check(prefix + "books-" + hero)
        tap(read)
        page.wait_for_selector(".fx-bg")
        require(title in page.locator(".fx-bg").inner_text(), "wrong skill acquired")
        page.wait_for_timeout(360)
        tap(".fx-bg .fx-ok")
        page.wait_for_selector(".fx-bg", state="detached")
        tap('[data-action="select-library-slot"][data-slot-index="3"]')
        equip = f'[data-action="quick-equip-skill"][data-skill-id="{skill}"]'
        require(title in page.locator("#library-skill-detail").inner_text(), "missing skill details")
        tap('[data-action="toggle-skill-detail"]')
        check(prefix + "mastery-" + hero)
        tap(equip)
        require(save()["party"][index]["equippedSkills"][3] == skill, "wrong personal deck")
        check(prefix + "loadout-" + hero)

    tap('[data-facility="hub"]')
    # Same seeded opening as the unit tests, with real casts from the edited decks.
    page.evaluate("""() => {
      const original = crypto.getRandomValues
      crypto.getRandomValues = function (a) {
        if (!(a instanceof Uint32Array) || a.length !== 1) return original.call(this, a)
        delete crypto.getRandomValues
        return a.fill(322)
      }
    }""")
    tap("#btn-hub-sortie")
    tap('.map-node.available[data-node-id="B1F/1/1/0"]')
    tap('[data-choice="fight"]')
    for (skill, title), mark in zip(pair, ["arcane", "breach"]):
        selector = f'.skill-card[data-skill-id="{skill}"]'
        require(title in page.locator(selector).inner_text(), "skill missing from battle")
        check("battle-book-" + skill)
        tap(selector)
        require(save()["run"]["battle"]["mark"]["kind"] == mark, "incorrect combat mark")
        if mark == "arcane":
            tap('[data-action="battle-hold"]')

    page.evaluate("""store => {
      localStorage.clear()
      for (const [k,v] of Object.entries(store)) localStorage.setItem(k,v)
    }""", original)
    page.reload()
    page.wait_for_selector("#btn-hub-sortie")
