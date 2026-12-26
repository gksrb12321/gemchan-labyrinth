/** Per-instance properties. Never write rolled stats back to the shared gear catalogue. */
const AFFIXES = Object.freeze({
  sharp: { name: '날카로운', key: 'atk', label: '출력', value: 2 },
  lucid: { name: '명석한', key: 'calc', label: '연산', value: 2 },
  swift: { name: '날렵한', key: 'agi', label: '민첩', value: 2 },
  sturdy: { name: '견고한', key: 'def', label: '내구', value: 2 },
});
const AFFIX_IDS = Object.keys(AFFIXES);

function nonNegativeInt(raw) {
  const n = typeof raw === 'string' ? Number(raw) : raw;
  return Number.isFinite(n) && n > 0 && n <= Number.MAX_SAFE_INTEGER ? Math.trunc(n) : 0;
}

export function getEnhanceLevel(gearOrLevel) {
  return nonNegativeInt(typeof gearOrLevel === 'object' ? gearOrLevel?.enhance : gearOrLevel);
}

export function normalizeGearTraits(gear) {
  const id = gear?.affixId;
  return {
    level: Math.max(1, nonNegativeInt(gear?.level)),
    quality: Math.min(100, nonNegativeInt(gear?.quality)),
    affixId: typeof id === 'string' && Object.hasOwn(AFFIXES, id) ? id : null,
  };
}

export function createGear(uid, id, traits) {
  return {
    uid, id, ...normalizeGearTraits(traits),
    extraSlots: 0, enhance: 0, fractured: false, locked: false, engravings: [],
  };
}

// Within the chosen item's weight interval the remaining fraction is uniform.
// Split it into 101 quality values and equally sized affix buckets (half unmodified).
// This preserves the original item odds and the exact RNG stream for boxes and batches.
export function rollGearTraits(level, fraction) {
  const buckets = AFFIX_IDS.length * 2;
  const n = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  const index = Math.min(101 * buckets - 1, Math.floor(n * 101 * buckets));
  const affixBucket = index % buckets;
  return {
    level: Math.max(1, nonNegativeInt(level)),
    quality: Math.floor(index / buckets),
    affixId: affixBucket < AFFIX_IDS.length ? null : AFFIX_IDS[affixBucket - AFFIX_IDS.length],
  };
}

export function canInscribe(data, gear, id) {
  const db = data?.gearsById?.[gear.id];
  const mod = data?.affixesById?.[id];
  return typeof id === 'string' && !!db && mod?.id === id && ['prefix','suffix'].includes(mod.type) &&
    mod.slots.includes(db.slot) && !db.affixIds?.includes(id);
}

export function getGearInfo(gear, data) {
  if (canInscribe(data, gear, gear.inscription)) {
    const mod = data.affixesById[gear.inscription];
    return `Lv.${gear.level} · 품질 ${gear.quality} · ${mod.name} (${mod.desc})`;
  }
  const { level, quality, affixId } = normalizeGearTraits(gear);
  const affix = AFFIXES[affixId];
  if (gear.inscription) return `Lv.${level} · 품질 ${quality} · 수식어 이식`;
  const suffix = affix ? ` · ${affix.name} (${affix.label} +${affix.value})` : '';
  return `Lv.${level} · 품질 ${quality}${suffix}`;
}

// Keep each source separate for the stats view and the bag's comparison panel.
export function getGearTraitBonuses(slot, gear, data) {
  const { level, quality, affixId } = normalizeGearTraits(gear);
  const affix = AFFIXES[affixId];
  const key = { weapon: 'atk', armor: 'maxHp', acc: 'maxMp' }[slot];
  const unit = slot === 'armor' ? 3 : 1;
  return {
    level: { [key]: Math.floor((level - 1) / 2) * unit },
    quality: { [key]: Math.floor(quality / 25) * unit },
    affix: canInscribe(data, gear, gear.inscription) ? data.affixesById[gear.inscription].stats : affix ? { [affix.key]: affix.value } : {},
  };
}
