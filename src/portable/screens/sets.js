import { modifier } from '../../engine/gear.js';
import {
  activeSets,
  claimCollection,
  craftSetGear,
  forgePrefixes,
  gearStats,
  isFloorUnlocked,
  materialName,
  quoteSetGear,
  setCollection,
} from '../../engine/stage10.js';
import { heroName, heroView, selectedHero } from '../api/heroes.js';
import { gearReward } from '../api/rewards.js';
import { statText } from '../components/costs.js';
import { rarityClass, rarityTag } from '../components/rarity.js';
import { showRewards } from '../components/rewards.js';

export function setStatus(state, data, item, slot) {
  const hero = heroView(state);
  const definition = data.gearsById[item.id];
  const set = data.expeditionSetsById[definition.setId];
  const active = activeSets(hero, data);
  const next = {
    ...hero.equipped,
    [slot.eqKey]: item.uid,
  };
  const projected = new Proxy(hero, {
    get: (target, key) => (key === 'equipped' ? next : target[key]),
  });
  const after = activeSets(projected, data);
  const lost = active.find(entry => !after.includes(entry));
  const note = lost ? `<div class="num-crimson">해제 · ${lost.name} · ${statText(lost.bonus)}</div>` : '';
  if (!set) {
    return note;
  }
  const on = after.includes(set);
  const worn = hero.equipped[slot.eqKey] === item.uid;
  return (
    note +
    `<div class="set-note ${on ? 'num-emerald' : ''}">${set.name} · ${on ? (worn ? '발동 중' : '장착 시 발동') : '서로 다른 2종 필요'} · ${statText(set.bonus)}</div>`
  );
}

function selectedRecipe(state, data) {
  const floor = state.selectedSetFloor || state.currentFloor;
  const set = data.expeditionSets.find(row => row.unlockFloor === floor) || data.expeditionSets[0];
  const collection = setCollection(state, data, set.id);
  const gear = collection.pieces.find(row => row.slot === state.selectedSetSlot) || collection.pieces[0];
  const prefix = forgePrefixes.includes(state.selectedSetPrefix) ? state.selectedSetPrefix : 'sharp';
  const quote = quoteSetGear(state, data, gear.id, prefix);
  return {
    set,
    collection,
    gear,
    prefix,
    quote,
  };
}

function forgedStats(gear, quote) {
  return statText(
    gearStats(gear, {
      itemLv: quote.itemLv,
      quality: 100,
      enhance: 0,
    })
  );
}

export function setForge(state, data) {
  const { set, collection, gear, prefix, quote } = selectedRecipe(state, data);
  const { material, shards, metal } = quote.cost;
  const active = activeSets(state, data, selectedHero(state));
  const parts = collection.pieces
    .map(piece => {
      const owned = collection.owned.includes(piece.id);
      const slotLabels = {
        weapon: '무기',
        armor: '방어구',
        acc: '장신구',
      };
      return `<button type="button" class="set-piece ${rarityClass(piece.rarity)}" aria-pressed="${piece.id === gear.id}"
      data-action="set-part" data-slot="${piece.slot}">
      <span>${slotLabels[piece.slot]} ${owned ? '<b>보유</b>' : ''}</span>
      <strong>${piece.name}</strong>
      <small>${forgedStats(piece, quote)
        .split(' ')
        .map(stat => `<span>${stat}</span>`)
        .join(' ')}</small>
    </button>`;
    })
    .join('');
  const traits = forgePrefixes
    .map(
      id => `<button type="button" class="pill-btn" data-action="set-prefix"
    data-prefix="${id}" aria-pressed="${id === prefix}">${modifier(data, id).desc}</button>`
    )
    .join('');
  const cost = (label, have, need) => `<div class="set-cost ${have < need ? 'short' : ''}">
    <span>${label}</span><b class="mono">${have} / ${need}</b></div>`;
  const button = quote.canCraft
    ? modifier(data, prefix).name + ' ' + gear.name + ' 제작'
    : quote.lock || '제작 재료 부족';
  const count = collection.owned.length;
  return `<div id="set-forge" class="set-forge">
    <button type="button" class="set-picker" data-action="set-list">
      <span class="s-pill info">${quote.floor}</span><strong>${set.name}</strong>
      <span>층 선택 ▾</span>
    </button>
    <div class="set-head"><b>같은 영웅에게 2종 장착</b><strong>${statText(set.bonus)}</strong></div>
    <div class="set-parts">${parts}</div>
    <div class="set-head"><b>기본 접두어 선택</b>${rarityTag(gear.rarity)}<span>Lv.${quote.itemLv} · 각인 ${gear.slots}칸</span></div>
    <div class="set-traits">${traits}</div>
    <small>위 수치는 등급과 제작 레벨을 반영해요. 접두어는 별도이며 같은 종류는 최고 단계만 적용돼요.</small>
    <div class="set-costs">${cost(quote.materialName, state.materials?.[quote.key] ?? 0, material)}${cost('분해금속', state.metal, metal)}${cost('파편', state.shards, shards)}</div>
    <button type="button" class="cta-btn" data-action="set-make" data-rev="${quote.revision}" ${quote.canCraft ? '' : 'disabled'}>${button}</button>
    <div class="set-source"><small>${quote.floor} 의뢰·고유 사건에서 소재 획득<br>제작 품질 100 · 배낭에서 장착</small>
      ${!state.inDungeon && isFloorUnlocked(state, quote.floor) ? `<button type="button" class="pill-btn" data-action="codex-jump-floor" data-floor="${quote.floor}">${quote.floor} 출정 준비 ›</button>` : ''}
    </div>
    <div class="order-strip"><div><strong>세트 수집 · ${count}/3</strong><small>서로 다른 3종 보유 · 촉매 1, 책갈피 2</small></div>
      <button type="button" class="pill-btn accent" data-action="set-prize" data-rev="${state.revision}"
        ${collection.canClaim ? '' : 'disabled'}>${collection.claimed ? '수령 완료' : '첫 보상'}</button></div>
    ${active.length ? `<small>${heroName(selectedHero(state))} 적용 중 · ${active.map(activeSet => activeSet.name + ' ' + statText(activeSet.bonus)).join(' / ')}</small>` : ''}
  </div>`;
}

export function setPicker(app, data) {
  const state = app.state;
  app.modal.open(
    '층별 세트 · ' + (state.codex.setClaims?.length ?? 0) + '/11',
    '원하는 세트를 선택해요. 각 층의 장비는 유물 감정과 보물상자에서도 나와요.',
    data.expeditionSets.map(set => {
      const collection = setCollection(state, data, set.id);
      const material = materialName(set.unlockFloor);
      return {
        label:
          set.unlockFloor +
          ' · ' +
          set.name +
          '   ' +
          (collection.claimed ? '수령 완료' : collection.owned.length + '/3') +
          '\n' +
          statText(set.bonus) +
          ' · ' +
          material,
        cls: 'pack-choice',
        onSelect: () => {
          state.selectedSetFloor = set.unlockFloor;
          app.commit();
        },
      };
    }),
    {
      closable: true,
    }
  );
}

export function forgeAction(app, data, feedback, action, rev) {
  const state = app.state;
  if (Number(rev) !== state.revision) {
    return;
  }
  const { set, gear, prefix, quote } = selectedRecipe(state, data);
  if (action === 'claim') {
    const receipt = claimCollection(state, data, set.id, Number(rev));
    feedback(receipt, '세트 수집 완료 · 심연 촉매 +1, 책갈피 +2');
    return;
  }
  if (!quote.canCraft) {
    return;
  }
  const { material, metal, shards } = quote.cost;
  const title = modifier(data, prefix).name + ' ' + gear.name;
  app.modal.open(
    '세트 제작 확인',
    title +
      ' · Lv.' +
      quote.itemLv +
      ' · 품질 100\n' +
      forgedStats(gear, quote) +
      ' · 접두어 ' +
      modifier(data, prefix).desc +
      '\n' +
      quote.materialName +
      ' ' +
      material +
      '개, 분해금속 ' +
      metal +
      '개, 파편 ' +
      shards +
      '개를 소모해요.',
    [
      {
        label: '제작 확정',
        cls: 'btn-gold',
        onSelect: () => {
          const result = craftSetGear(state, data, gear.id, prefix, Number(rev));
          feedback(result, title + ' 완성 · 배낭에서 장착해 봐.');
          if (result.ok) {
            showRewards({
              title: '세트 장비 완성',
              items: [
                {
                  ...gearReward(gear, data),
                  desc: title + ' · ' + modifier(data, prefix).desc,
                },
              ],
            });
          }
        },
      },
      {
        label: '취소',
      },
    ],
    {
      closable: true,
    }
  );
}
