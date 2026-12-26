/** A quote is a snapshot. Recompute from the two UIDs before consuming any resources. */
import { validId } from './state.js';
import { RARITY_ORDER, engravingCollisions } from './appraiser.js';
import { getGearInfo, normalizeGearTraits, canInscribe } from './gear.js';
import { clampVitals } from './stats.js';

export function protectedMaterial(state, gear) {
  return gear.locked || gear.fractured || Object.values(state.equipped).includes(gear.uid)
    || state.presets.some(p => p && Object.values(p.equipped).includes(gear.uid));
}

function unique(state, uid) {
  if (!validId(uid)) return null;
  const found = state.inventoryGear.filter(g => g.uid === uid);
  return found.length === 1 ? found[0] : null;
}

export function fusionQuotes(state, data, kept, used) {
  const main = unique(state, kept);
  const donor = unique(state, used);
  if (state.inDungeon || !main || !donor || main === donor || main.fractured || protectedMaterial(state, donor)) return [];
  const a = data.gearsById[main.id], b = data.gearsById[donor.id];
  if (!a || !b || a.slot !== b.slot || !Array.isArray(donor.engravings)) return [];
  if (donor.engravings.length) {
    const collisions = engravingCollisions(state);
    if (donor.engravings.some(e => !validId(e?.uid) || collisions.has(e.uid))) return [];
  }
  const quotes = [];
  const signature = JSON.stringify([main, donor]);
  function add(op, title, gold, shards, patch) {
    if (![gold, shards].every(Number.isSafeInteger)) return;
    quotes.push({ op, title, gold, shards, kept, used, signature, patch,
      description: getGearInfo({ ...main, ...patch }, data) + ' · 강화 +' + (patch.enhance ?? main.enhance),
      affordable: state.gold >= gold && state.shards >= shards });
  }
  const target = normalizeGearTraits(main), from = normalizeGearTraits(donor);
  if (target.quality < 100 && RARITY_ORDER.indexOf(b.rarity) >= RARITY_ORDER.indexOf(a.rarity) - 1) {
    const gain = from.quality > target.quality ? Math.min(6, from.quality - target.quality) : 2;
    const quality = Math.min(100, target.quality + gain);
    add('quality', '본체 합성 · 품질 ' + target.quality + ' → ' + quality, 90, 75, {quality});
  }
  const level = Math.min(target.level + 4, from.level, state.lv);
  if (level > target.level) {
    const n = level - target.level;
    add('level', '재단조 · 장비 Lv.' + target.level + ' → ' + level, n * 55, n * 40, {level});
  }
  const inherit = donor.enhance > main.enhance;
  const cost = [80 + 20 * donor.enhance, 50 + 15 * donor.enhance];
  if (inherit) add('enhance', '강화 계승 · +' + main.enhance + ' → +' + donor.enhance, ...cost, {enhance: donor.enhance});
  const mods = new Set([from.affixId, donor.inscription, ...(b.affixIds || [])]);
  for (const id of mods) {
    if (!id || id === main.affixId || id === main.inscription) continue;
    const innate = from.affixId === id;
    if (!innate && !canInscribe(data, main, id)) continue;
    const change = {affixId: innate ? id : null, inscription: innate ? null : id};
    const label = innate ? getGearInfo(donor, data).split(' · ').at(-1) : data.affixesById[id].name + ' · ' + data.affixesById[id].desc;
    add('move-' + id, '이식 · ' + label, 75, 90, change);
    if (inherit) add('both-' + id, '강화 +' + donor.enhance + ' 계승 및 이식 · ' + label,
      cost[0] + 75, cost[1] + 90, {...change, enhance: donor.enhance});
  }
  return quotes;
}

export function applyFusion(state, data, quote) {
  const now = fusionQuotes(state, data, quote.kept, quote.used).find(q => q.op === quote.op);
  if (!now || now.signature !== quote.signature || now.gold !== quote.gold ||
      now.shards !== quote.shards || now.description !== quote.description) return {ok: false, reason: 'changed'};
  if (!now.affordable) return {ok: false, reason: 'funds'};
  const main = unique(state, now.kept), donor = unique(state, now.used);
  state.gold -= now.gold;
  state.shards -= now.shards;
  state.engravingsBag.push(...donor.engravings);
  state.inventoryGear.splice(state.inventoryGear.indexOf(donor), 1);
  Object.assign(main, now.patch);
  if (!main.inscription) delete main.inscription;
  if (state.selectedInvItem === 'gear:' + now.used) state.selectedInvItem = null;
  state.selectedWorkshopGearUid = main.uid;
  clampVitals(state, data);
  return {ok: true, returned: donor.engravings.length};
}
