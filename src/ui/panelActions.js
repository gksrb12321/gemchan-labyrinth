/**
 * What the taps on the city, workshop, bag, stats and codex screens do.
 *
 * `app` is the shell from main.js. Every handler gets the button's dataset and the button itself, asks the engine
 * to do the work, and lets the shell save and redraw. No rule lives here.
 */

import {
  RARITY_ORDER,
  appraiseBatch,
  appraiseRelic,
  dismantleBatch,
  dismantleGear,
  getAppraisalCost,
  identifyRelic,
  toggleGearLock,
} from '../engine/appraiser.js';
import { useBookmark } from '../engine/books.js';
import { claimAllCodexRewards, claimCodexReward } from '../engine/codex.js';
import { pickDialogue } from '../engine/dataLoader.js';
import { claimSurvey } from '../engine/exploration.js';
import { equipSkillToSlot, learnSkill, useSkillBook } from '../engine/library.js';
import { startRun } from '../engine/nodeRun.js';
import { craftCore, equip, equipSkill, inPreset, ownerOf, transfer } from '../engine/party.js';
import { startPractice } from '../engine/practice.js';
import { getSkillTrainingQuote, selectSkillBranch, trainSkill } from '../engine/skillMastery.js';
import { clampVitals } from '../engine/stats.js';
import {
  applyPreset,
  buyInnBlessing,
  buyShopItem,
  clearFracture,
  craftTargetedRelic,
  enhanceGear,
  equipGear,
  expandGearSlot,
  purifyEngraving,
  restInTown,
  savePreset,
  socketEngraving,
  unsocketEngraving,
  useFieldManaPotion,
  useFieldPotion,
} from '../engine/workshop.js';
import { openBookIndex, openPracticeArena } from './bookTracking.js';
import { openEngravingAlchemy } from './engravingAlchemy.js';
import { openFusion } from './fusion.js';
import { getEquippedSlotKey, getShortName } from './gearSlots.js';
import { heroName, selectedHero } from './heroes.js';
import { setListControl } from './listControls.js';
import { showRewardPopup } from './rewardPopup.js';
import { batchRewards, codexRewards, engravingReward, gearReward, snapshotRewards } from './rewards.js';
import { setSkillFilter } from './skillFilters.js';
import { openTownInvestment } from './townUpgrades.js';

const GEAR_FAIL = {
  level_required: '요구 레벨이 모자라. 조금 더 키우고 와!',
  forbidden_limit: '금기 각인은 두 사람을 합쳐 2개까지야. 다른 장비부터 빼 줘.',
  already_worn: '다른 사람이 끼고 있는 장비야. 교환 버튼을 눌러 줘.',
  in_dungeon: '교환은 도시에서만 할 수 있어.',
  busy: '전투나 사건이 끝난 다음에 바꿀 수 있어.',
  invalid_skill: '이 사람이 쓸 수 없는 스킬이야.',
  invalid_loadout: '네 칸을 모두 채워야 해.',
};
const failText = (res) => res.gem?.text || GEAR_FAIL[res.reason] || '지금은 할 수 없어. 조건을 다시 확인해 줘.';

export function createPanelActions(app) {
  const { data, modal, say, stabilizerChoices } = app;

  /** Says the engine's line, or why it refused. */
  function tell(res, success = '') {
    if (res.ok === false) say('gemchan', failText(res));
    else if (res.gem) say('gemchan', res.gem.text);
    else if (success) say('gemchan', success);
  }

  /** Runs one engine call, tells the outcome, saves and redraws. */
  function act(res, success) {
    tell(res, success);
    app.commit();
    return res;
  }

  const set = (fields) => { Object.assign(app.state, fields); app.commit(); };
  const toggled = (field, value) => (!value || app.state[field] === value ? null : value);
  const closeInspect = { inspectTab: 'summary', selectedInvItem: null, selectedEquippedSlot: null };

  /* ---------- Navigation and open panels ---------- */

  const navigation = {
    'open-view': ({ view }) => app.openView(view),
    'open-facility': (options) => app.openView('town', options),
    'town-facility': (options) => app.openView('town', options),
    'facility-sub': ({ sub }) => {
      app.setSubView(app.state.townFacility, sub);
      app.commit();
      app.scrollTop();
    },
    'select-hero': ({ hero }) => set({ ...closeInspect, selectedHero: hero, gearSlotFilter: 'all', selectedWorkshopGearUid: null, selectedWorkshopEngUid: null, selectedLibrarySkillId: null, librarySkillDetail: false }),
    'inspect-tab': ({ inspectTab }) => set({ inspectTab }),
    'close-inspect': () => set(closeInspect),
    'inspect-equipped': ({ eqSlot, slot }, el) => {
      const closing = el.getAttribute('aria-expanded') === 'true';
      set({ selectedInvItem: null, inspectTab: 'summary', selectedEquippedSlot: closing ? null : eqSlot, gearSlotFilter: closing ? 'all' : slot });
    },
    'inspect-item': ({ inspectKey }, el) => {
      const closing = el.getAttribute('aria-expanded') === 'true';
      set({ inspectTab: 'summary', selectedInvItem: closing ? null : inspectKey, ...(closing && { selectedEquippedSlot: null }) });
    },
    'inv-tab': ({ invTab }) => set({ ...closeInspect, inventoryTab: invTab }),
    'gear-slot-filter': ({ slot }) => set({ ...closeInspect, gearSlotFilter: slot || 'all' }),
    'list-control': ({ field, value }) => { if (setListControl(app.state, field, value)) app.commit(); },
    'inspect-stat': ({ stat }) => set({ selectedStatKey: toggled('selectedStatKey', stat), selectedDerivedKey: null }),
    'inspect-derived': ({ derived }) => set({ selectedDerivedKey: toggled('selectedDerivedKey', derived), selectedStatKey: null }),
    'stats-tab': ({ statsTab }) => set({ statsTab }),
    'codex-tab': ({ codexTab }) => set({ codexTab: codexTab || 'floors' }),
  };

  /* ---------- City ---------- */

  const city = {
    'rest-town': () => act(restInTown(app.state, data)),
    'buy-blessing': ({ blessingId }) => act(buyInnBlessing(app.state, blessingId)),
    'buy-shop': ({ shopId }) => act(buyShopItem(app.state, data, shopId)),
    'town-invest': () => openTownInvestment(modal, app.state, data, (gem) => { say('gemchan', gem.text); app.commit(); }),
    'select-sortie-floor': ({ floor }) => set({ sortieFloorId: toggled('sortieFloorId', floor), sortieContracts: [] }),
    'toggle-risk-contract': ({ contract }) => {
      const picked = app.state.sortieContracts || [];
      set({ sortieContracts: picked.includes(contract) ? picked.filter((id) => id !== contract) : [...picked, contract].slice(0, 2) });
    },
    'confirm-sortie': ({ floor }) => {
      const res = startRun(app.state, data, floor, { contracts: app.state.sortieContracts || [] });
      if (res.ok) {
        app.enterRun();
        say('gemchan', pickDialogue(data, `explore_enter_${floor}`) || pickDialogue(data, 'explore_enter'));
      } else say('gemchan', '출정 조건을 다시 확인해 줘!');
      app.commit();
      app.scrollTop();
    },
    'codex-jump-floor': ({ floor }) => {
      Object.assign(app.state, { sortieFloorId: floor, sortieContracts: [] });
      app.openView('dungeon');
    },
    'save-preset': ({ presetIndex }) => {
      const { state } = app;
      const index = Number(presetIndex);
      const weapon = state.inventoryGear.find((g) => g.uid === state.party[0].equipped.weapon);
      const name = getShortName(data.gearsById[weapon?.id]?.name || '무기 없음', 8);
      const save = () => act(savePreset(state, index, name), `프리셋 ${index + 1}번에 두 사람 장비랑 스킬을 저장했어♡`);
      const old = state.presets[index];
      if (!old) save();
      else {
        modal.open(`프리셋 ${index + 1} 덮어쓰기`, `[${old.name}] 대신 지금 두 사람의 장비와 스킬을 저장할까?`, [
          { label: '덮어쓴다', cls: 'btn-primary', onSelect: save },
          { label: '취소' },
        ]);
      }
    },
    'apply-preset': ({ presetIndex }) => {
      const index = Number(presetIndex);
      const res = applyPreset(app.state, data, index);
      const missing = [
        res.skippedGear?.length > 0 && `장비 ${res.skippedGear.length}개`,
        res.skippedSkills?.length > 0 && `스킬 ${res.skippedSkills.length}개`,
      ].filter(Boolean).join(', ');
      act(res, missing
        ? `프리셋 ${index + 1}번으로 갈아입었는데, ${missing}는 이제 없어서 못 꼈어!`
        : `프리셋 ${index + 1}번 장착 완료! 이 천재는 옷 갈아입는 것도 빠르다구~`);
    },
  };

  /* ---------- Library ---------- */

  const library = {
    'select-library-slot': ({ slotIndex }) => set({ selectedSkillSlot: Number(slotIndex) }),
    'select-library-skill': ({ skillId }) => set({ selectedLibrarySkillId: toggled('selectedLibrarySkillId', skillId), librarySkillDetail: false }),
    'toggle-skill-detail': () => set({ librarySkillDetail: !app.state.librarySkillDetail }),
    'skill-filter': ({ field, value }) => { if (setSkillFilter(app.state, field, value)) app.commit(); },
    'quick-equip-skill': ({ slotIndex, skillId }) => {
      const hero = selectedHero(app.state);
      app.state.librarySkillDetail = false;
      if (hero === 'gemchan') act(equipSkillToSlot(app.state, data, Number(slotIndex), skillId));
      else act(equipSkill(app.state, data, hero, Number(slotIndex), skillId), `${heroName(hero)} 스킬 순서를 바꿨어.`);
    },
    'learn-skill': ({ skillId }) => learn(learnSkill, skillId),
    'use-skill-book': ({ skillId }) => learn(useSkillBook, skillId),
    'train-skill': ({ skill: skillId }) => {
      const skill = data.skillsById[skillId];
      const quote = getSkillTrainingQuote(app.state, skill);
      if (!quote?.canPay) return;
      modal.open(`[${skill.name}] 숙련 Lv.${quote.nextLevel}`,
        `남은 ${quote.nextXp - quote.xp} XP를 마력 파편 ${quote.cost}개로 채울까? 전투에서 시전해도 숙련도가 올라가.`, [
          { label: `◆${quote.cost} 사용`, cls: 'btn-gold', onSelect: () => act(trainSkill(app.state, data, skill.id, quote.xp)) },
          { label: '취소' },
        ]);
    },
    'skill-branch': ({ skill, branch }) => act(selectSkillBranch(app.state, data, skill, branch)),
    'read-books': () => {
      const { state } = app;
      const id = state.skillBooks.find((key) => !state.unlockedSkills.includes(key));
      if (!id) return;
      Object.assign(state, { selectedHero: 'gemchan', inventoryTab: 'consumables', selectedInvItem: `book:${id}` });
      const filter = state.inventoryLists?.consumables?.filter;
      if (filter && filter !== 'book') setListControl(state, 'filter', 'all');
      app.openView('inventory');
    },
    'book-index': () => openBookIndex(modal, app.state, data, (id, op) => {
      if (op) {
        const text = useBookmark(app.state, data, id);
        if (text) act({ gem: { text } });
        return;
      }
      app.state.trackedBook = id;
      say('gemchan', id ? `[${data.skillsById[id].name}] 추적 시작! 찾은 책은 배낭에서 읽으면 돼~` : '추적 해제! 지금까지 모은 기록은 남겨 뒀어.');
      app.commit();
    }),
    'practice-arena': () => openPracticeArena(modal, app.state, data, (id) => {
      const result = startPractice(app.state, data, id);
      if (!result.ok) {
        say('gemchan', '지금은 입장할 수 없어. 파편과 도서관 단계를 확인해 봐.');
        return;
      }
      if (result.session) app.beginPractice(result.session);
      app.commit();
    }),
  };

  function learn(method, skillId) {
    const res = method(app.state, data, skillId);
    if (res.consumedBook) app.state.selectedInvItem = null;
    app.state.librarySkillDetail = false;
    act(res);
    if (!res.consumedBook) return;
    const skill = data.skillsById[res.skillId];
    showRewardPopup({ title: '새 술식 습득!', items: [{ type: 'skillbook', name: skill.name, rarity: skill.rarity, desc: skill.desc }], gemLine: res.gem?.text });
  }

  /* ---------- Gear and workshop ---------- */

  const gear = {
    'equip-gear': ({ gearUid }) => {
      const { state } = app;
      const inBag = state.view === 'inventory';
      const res = equipGear(state, data, gearUid, inBag ? state.selectedEquippedSlot : null, selectedHero(state));
      if (res.ok && inBag) Object.assign(state, { selectedInvItem: null, selectedEquippedSlot: getEquippedSlotKey(state, gearUid) });
      state.inspectTab = 'summary';
      act(res, `${heroName(selectedHero(state))} 장비를 바꿨어.`);
    },
    'transfer-gear': ({ gearUid, eqSlot }) => {
      const { state } = app;
      const hero = selectedHero(state);
      const res = transfer(state, data, ownerOf(state, gearUid), { hero, slot: eqSlot }, gearUid, state.revision);
      if (res.ok) Object.assign(state, { selectedInvItem: null, selectedEquippedSlot: eqSlot });
      act(res, `${heroName(hero)}에게 넘겼어. 끼고 있던 장비는 서로 맞바꿨어.`);
    },
    'unequip-gear': ({ eqSlot }) => {
      // Keep the replacement target, especially for the second accessory
      Object.assign(app.state, { inspectTab: 'summary', selectedInvItem: null, selectedEquippedSlot: eqSlot });
      act(equip(app.state, data, selectedHero(app.state), eqSlot, null), '장비를 벗었어.');
    },
    'toggle-gear-lock': ({ gearUid }) => {
      const { state } = app;
      const res = toggleGearLock(state, gearUid);
      const filtered = ['locked', 'unlocked'].includes(state.inventoryLists?.gear?.filter);
      if (res.ok && filtered && state.selectedInvItem === `gear:${gearUid}`) Object.assign(state, closeInspect);
      act(res, res.locked ? '잠가 뒀어! 이제 실수로 갈아 버릴 일은 없겠지~' : '잠금 해제! 분해소에 들고 가도 난 모른다?');
    },
    'use-field-potion': ({ hero }) => act(useFieldPotion(app.state, data, hero)),
    'use-field-mana': ({ hero, manaKind }) => act(useFieldManaPotion(app.state, data, manaKind, hero)),
    'select-workshop-gear': ({ gearUid, jump }) => {
      set({ selectedWorkshopGearUid: gearUid, selectedWorkshopEngUid: null });
      if (jump) document.getElementById('work-card')?.scrollIntoView({ block: 'start' });
    },
    'select-workshop-eng': ({ engUid }) => set({ selectedWorkshopEngUid: toggled('selectedWorkshopEngUid', engUid) }),
    'workshop-slot-filter': ({ slot }) => set({ workshopSlotFilter: slot || 'all' }),
    'select-craft-slot': ({ slot }) => set({ craftSlot: slot }),
    'select-craft-floor': ({ floor }) => set({ craftFloorId: floor }),
    'expand-slot': ({ gearUid }) => act(expandGearSlot(app.state, data, gearUid)),
    'enhance-gear': ({ gearUid, expectedLevel }) => {
      const { state } = app;
      const res = enhanceGear(state, data, gearUid, { expectedLevel: Number(expectedLevel), useStabilizer: Boolean(stabilizerChoices[gearUid]) });
      if (res.ok && res.usedStabilizer && (state.stabilizers || 0) < 1) delete stabilizerChoices[gearUid];
      clampVitals(state, data);
      if (res.ok && res.outcome !== 'success') act({ gem: { text: `${res.gem.text} ${pickDialogue(data, 'enhance_fail')}` } });
      else act(res);
    },
    'clear-fracture': ({ gearUid }) => {
      const res = clearFracture(app.state, data, gearUid);
      clampVitals(app.state, data);
      act(res);
    },
    'socket-eng': ({ gearUid, engUid }) => {
      const res = socketEngraving(app.state, data, gearUid, engUid);
      if (res.ok) app.state.selectedWorkshopEngUid = null;
      act(res);
    },
    'unsocket-eng': ({ gearUid, engUid }) => {
      const res = unsocketEngraving(app.state, data, gearUid, engUid);
      app.state.selectedWorkshopEngUid = null;
      act(res ?? {}, '각인을 떼어 보관함에 넣었어.');
    },
    'purify-eng': ({ engUid }) => act(purifyEngraving(app.state, data, engUid)),
    'open-fusion': () => openFusion(modal, app.state, data, (result, quote) => {
      if (result.ok) {
        delete stabilizerChoices[quote.used];
        say('gemchan', `가공 완료! ${quote.description}${result.returned ? ` · 각인 ${result.returned}개 반환` : ''}`);
      } else say('gemchan', '재료나 비용이 달라졌어. 다시 확인해 줘!');
      app.commit();
    }, () => { app.setSubView('workshop', 'craft'); app.commit(); }),
    'craft-targeted-relic': ({ slot, floor }) => {
      const res = craftTargetedRelic(app.state, data, slot, floor);
      if (!res.ok) {
        act({ gem: res.gem || { text: '재료가 모자라잖아! 분해금속과 파편, 골드부터 챙겨 와~' } });
        return;
      }
      app.state.craftFloorId = floor;
      const gemLine = '짜잔~ 부위는 확실하게 맞춰 줬어! 뭐가 나올지는 감정소에서 확인해♡';
      act({ gem: { text: gemLine } });
      showRewardPopup({ title: '유물 연성 성공!', items: [{ type: 'relic', name: res.relic.label, rarity: res.relic.rolledRarity, amount: 1 }], gemLine });
    },
    'craft-core': ({ core }) => {
      const res = craftCore(app.state, data, core);
      act(res, '코어 완성! 심장이 뛰는 소리 들려? 바로 끼워 보자♡');
      if (res.ok) showRewardPopup({ title: '코어 제작 완료', items: [gearReward({ id: core }, data)] });
    },
  };
  for (const name of ['promote-eng', 'fuse-forbidden', 'lock-eng', 'synthesize-mut']) {
    gear[name] = (dataset) => openEngravingAlchemy(modal, app.state, data, name, dataset, (res) => act(res));
  }

  /* ---------- Appraiser and codex ---------- */

  function finishAppraisal(uid, choice) {
    const { state } = app;
    const res = appraiseRelic(state, data, uid, Math.random, choice);
    if (!res.ok) {
      act(res);
      return;
    }
    const item = res.itemKind === 'gear' ? gearReward({ id: res.itemId }, data) : engravingReward(res.itemId, data);
    if (res.gearInfo) item.desc = [res.gearInfo, item.desc].filter(Boolean).join(' · ');
    const rare = res.rewardType === 'relic_box' || res.itemKind === 'gear' && RARITY_ORDER.indexOf(item.rarity) >= RARITY_ORDER.indexOf('희귀');
    const gemLine = rare ? pickDialogue(data, 'loot_rare', { fallback: res.gem?.text }) : res.gem?.text;
    act({ gem: { text: gemLine } });
    showRewardPopup({
      source: 'appraisal', gemLine,
      items: [item, ...(res.shardsBonus > 0 ? [{ type: 'shards', amount: res.shardsBonus }] : []), ...(res.gotCatalyst ? [{ type: 'catalysts', amount: 1 }] : [])],
    });
  }

  function showDismantled(title, res, count) {
    showRewardPopup({
      source: 'event', mode: 'toast', title,
      items: [
        { type: 'gold', amount: res.gold ?? res.totalGold },
        { type: 'shards', amount: res.shards ?? res.totalShards },
        { type: 'item', name: '강화석 · 분해금속 각', amount: count },
        ...((res.affixDust ?? res.totalDust) ? [{ type: 'item', name: '수식어 가루', amount: res.affixDust ?? res.totalDust }] : []),
      ],
    });
  }

  const appraiser = {
    'appraise-relic': ({ relicUid }) => {
      const relic = app.state.unidentifiedRelics.find((r) => r.uid === relicUid);
      const lens = identifyRelic(app.state, data, relic);
      if (!lens?.dual) {
        finishAppraisal(relicUid);
        return;
      }
      modal.open(`선택 감정 · ${relic.rolledRarity}`, `같은 부위의 후보 중 하나를 선택해. 취소해도 후보는 그대로야. 감정료 ${getAppraisalCost(relic, app.state)}G`, [
        ...lens.rows.map((row, i) => ({ label: `${data.gearsById[row.itemId].name} · ${row.info}`, onSelect: () => finishAppraisal(relicUid, i) })),
        { label: '나중에 선택' },
      ]);
    },
    'appraise-batch': () => {
      const before = snapshotRewards(app.state);
      const res = appraiseBatch(app.state, data);
      if (!res.ok || !res.count) {
        act(res);
        return;
      }
      const items = batchRewards(res.results, data).sort((a, b) => RARITY_ORDER.indexOf(b.rarity) - RARITY_ORDER.indexOf(a.rarity));
      for (const type of ['shards', 'catalysts']) items.push({ type, amount: app.state[type] - before.counts[type] });
      const gemLine = `${res.count}개 한 번에 감정 완료! 총 ${res.totalGoldSpent}G 썼어~`;
      act({ gem: { text: gemLine } });
      showRewardPopup({ source: 'appraisal', title: `일괄 감정 완료 (${res.count}개)`, items, gemLine });
    },
    'dismantle-batch': ({ maxRarity }) => {
      const res = dismantleBatch(app.state, data, { maxRarity });
      if (!res.ok || !res.count) {
        act(res);
        return;
      }
      for (const uid of res.dismantledUids) delete stabilizerChoices[uid];
      act({ gem: { text: `잡템 ${res.count}개 싹 갈아 버렸어~${res.returnedEngravings ? ` 각인 ${res.returnedEngravings}개는 보관함에 돌려놨어.` : ''}` } });
      showDismantled(`일괄 분해 완료 (${res.count}개)`, res, res.count);
    },
    'dismantle-gear': ({ gearUid }) => {
      const { state } = app;
      const run = () => {
        const res = dismantleGear(state, data, gearUid);
        if (res.ok) delete stabilizerChoices[gearUid];
        clampVitals(state, data);
        act(res);
        if (res.ok) showDismantled('장비 분해 완료', res, 1);
      };
      const item = state.inventoryGear.find((g) => g.uid === gearUid);
      const db = data.gearsById[item?.id];
      const tags = item ? [
        inPreset(state, gearUid) && '프리셋에 사용 중',
        (item.inscription || item.affixes) && '수식어 가공',
        item.quality === 120 && '품질 120',
        item.enhance > 0 && `+${item.enhance} 조율`,
        db?.rarity === '신화' && '신화 등급',
      ].filter(Boolean) : [];
      if (!tags.length || ownerOf(state, gearUid)) {
        run();
        return;
      }
      modal.open('귀중한 장비 분해 확인', `[${db?.name || item.id}] (${tags.join(' · ')})을(를) 정말 분해할까?\n조율 비용은 환급되지 않고 장착 각인만 보관함으로 반환돼.`, [
        { label: '분해한다', cls: 'btn-danger', onSelect: run },
        { label: '취소' },
      ]);
    },
    'claim-survey': ({ floor }) => {
      if (!claimSurvey(app.state, floor)) return;
      act({ gem: { text: `${floor}를 한 번에 전부 탐사했어! 심연의 촉매 하나를 받았어♡` } });
      showRewardPopup({ source: 'codex', title: `${floor} 완전 탐사`, items: [{ type: 'catalysts', amount: 1 }] });
    },
    'claim-codex-reward': ({ mobId, tierIdx }) => showCodexReward(claimCodexReward(app.state, data, mobId, Number(tierIdx)), (res) => `도감 보상 · ${res.mobName}`),
    'claim-all-codex': () => showCodexReward(claimAllCodexRewards(app.state, data), (res) => `도감 보상 일괄 수령 (${res.count}건)`),
  };

  function showCodexReward(res, title) {
    act(res);
    const items = res.ok ? codexRewards(res.rewards) : [];
    if (items.length > 0) showRewardPopup({ source: 'codex', title: title(res), items, gemLine: res.gem?.text });
  }

  return { ...navigation, ...city, ...library, ...gear, ...appraiser };
}
