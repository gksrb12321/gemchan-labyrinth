"""Exercise party stock, core costs and the bag in an isolated town save."""


def check_gear(page, key, save, tap, check, require):
    original = page.evaluate("() => ({...localStorage})")
    state = save()
    state.update(gold=2000, shards=80, metal=5)
    page.evaluate("([key,s])=>localStorage.setItem(key,JSON.stringify(s))", [key, state])
    page.reload()

    tap("#fac-shop")
    tap('button[data-sub="gear"]')
    require(page.locator("[data-shop-id]").count() == 10, "incomplete gear shop")
    require("출력+10" in page.locator("#main-view").inner_text(), "shop missing uncommon weapon bonus")
    require(page.locator('[data-shop-id="shop_gp_atlas"]').is_disabled(), "late shop item unlocked early")
    check("gear-stock")
    tap('[data-shop-id="shop_gp_brace"]')
    require(save()["gold"] == 1860 and save()["inventoryGear"][-1]["id"] == "gp_brace", "gear purchase failed")
    weapon = save()["inventoryGear"][-1]["uid"]

    tap("#nav-workshop")
    tap('button[data-sub="mutate"]')
    tap('button[data-sub="core"]')
    require(page.locator("[data-core]").count() == 13, "incomplete core catalogue")
    require(page.locator('[data-core="core_bastion"]').is_disabled(), "legendary cost ignored")
    check("gear-cores")
    tap('[data-core="core_relay"]')
    page.wait_for_selector(".fx-bg")
    page.wait_for_timeout(360)
    tap(".fx-bg .fx-ok")
    page.wait_for_selector(".fx-bg", state="detached")
    require(save()["metal"] == save()["shards"] == 0, "wrong rare core price")
    core = save()["inventoryGear"][-1]["uid"]

    tap("#nav-inventory")
    for index, hero in enumerate(["gemchan", "gptchan"]):
        tap(f'.hero-tab[data-hero="{hero}"]')
        tap(f'[data-inspect-key="gear:{weapon}"]')
        require("버팀 충각" in page.locator("#item-inspect").inner_text(), "shop comparison missing")
        check("gear-shop-" + hero)
        tap(f'[data-inspect-key="gear:{core}"]')
        require("동료 MP +3" in page.locator("#item-inspect").inner_text(), "core passive missing")
        check("gear-passive-" + hero)
        if index == 1:
            tap('#item-inspect [data-action="equip-gear"]')
            require(save()["party"][1]["equipped"]["core"] == core, "wrong core owner")

    page.evaluate("""store => {
      localStorage.clear()
      for (const [k,v] of Object.entries(store)) localStorage.setItem(k,v)
    }""", original)
    page.reload()
    page.wait_for_selector("#btn-hub-sortie")
