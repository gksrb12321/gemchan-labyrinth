// Keep the catalogue immutable during play. An instance only stores its UID, rank, state and progress.
import { findEquippedEngraving, getAllEquippedEngravings, isCursePenaltyActive, nextUid } from './state.js';

export const rankOf = e => [2, 3].includes(e?.rank) ? e.rank : 1;
export const rankName = e => ['I', 'II', 'III'][rankOf(e) - 1];
export const isForbidden = e => typeof e?.id === 'string' && e.id.startsWith('ff_');
export const MAX_FORBIDDEN = 2;
export const forbiddenLimit = () => ({ ok:false, reason:'forbidden_limit',
  gem:{mood:'annoyed',text:'금기 융합은 두 개까지만 동시에 장착할 수 있어. 먼저 하나를 빼 줘!'} });

export function forbiddenCount(state, equipped = state.equipped) {
  if (state.party) return state.party.reduce((n,m)=>n+getAllEquippedEngravings({...state,equipped:m.equipped}).filter(isForbidden).length,0);
  return getAllEquippedEngravings({...state, equipped}).filter(isForbidden).length;
}

function rankValues(table, index, neverScale) {
  return Object.fromEntries(Object.entries(table || {}).map(([field, values]) => {
    if (values.length !== 3 || values.some(v => !Number.isFinite(v) && typeof v !== 'boolean'))
      throw Error('각인 승급 수치 누락 · ' + field);
    if (neverScale.has(field) && values.some(v => v !== values[0])) throw Error('고정 수치 변경 금지 · ' + field);
    return [field, values[index]];
  }));
}

function interpolate(format, values) {
  return format.replace(/\{(\w+)\}/g, (_, key) => {
    if (!Object.hasOwn(values, key)) throw Error('각인 설명 수치 누락 · ' + key);
    return values[key];
  });
}

// Party event and appraisal grants use the same UID sequence as sockets and synthesis.
export function grantPartyEngraving(state,data,id) {
  const db = data.engravingsById[id];
  if (!state.party || !db?.partyOnly || db.mutated) return null;
  const piece = {uid:nextUid(state,'e'),id,state:'active',progress:0,rank:1};
  state.engravingsBag.push(piece);
  return piece;
}

export function installEngravings(data) {
  const { engravingPromotions: p, forbiddenFusions: f } = data.stage9Pack;
  if (p.maxRank !== 3 || f.rules.maxEquippedForbiddenFusions !== MAX_FORBIDDEN || f.recipes.length !== 10)
    throw Error('각인 승급 또는 금기 규칙 불일치');
  const fixed = new Set([...p.rules.neverScaleFields,'thirdSkillAp0LimitPerTurn']);
  const scalingTable = {...p.scalingTable};
  for (const db of data.engravings) {
    if (db.partyOnly && !db.mutated) scalingTable[db.id] = db.scaling;
    const row = scalingTable[db.id];
    if (!db.mutated && row?.tier !== db.tier) throw Error('각인 등급 불일치 · ' + db.id);
    db.ranks = p.rankLabels.map((label, i) => {
      const scale = i ? p.steps[i-1].defaultBenefitMultiplier : 1;
      // Only the listed numeric benefits of mutations scale. AP, trigger counts, self damage and status immunities stay fixed.
      const benefit = db.mutated
        ? Object.fromEntries(Object.entries(db.promotionBenefits).map(([k,v]) =>
          [k, fixed.has(k) ? v : Number((v * scale).toFixed(db.partyOnly ? 0 : 4))]))
        : rankValues(row.benefitByRank, i, fixed);
      const penalty = rankValues(row?.curseByRank, i, fixed);
      const target = row?.targetByRank?.[i] ?? db.target;
      const values = { ...benefit, ...penalty, target };
      const text = k => i && db.rankText?.[k] ? interpolate(db.rankText[k], values) : db[k];
      return { label, benefit, penalty, target, optDesc:text('optDesc'), curseDesc:text('curseDesc'), overcomeDesc:text('overcomeDesc') };
    });
  }
  // Keep ordinary appraisal pools and ordinary mutations separate from the forbidden recipes.
  const pairs = new Set(data.mutationRecipes.map(r => [r.a,r.b].sort().join('+')));
  for (const recipe of f.recipes) {
    const key = [...recipe.ingredients].sort().join('+');
    if (!isForbidden(recipe) || data.engravingsById[recipe.id] || pairs.has(key)
      || recipe.ingredients.length !== 2 || recipe.ingredients.some(id => data.engravingsById[id]?.tier !== 'rare')
      || recipe.purifiable || recipe.overcomable || recipe.activeCurseCount !== 2) throw Error('금기 융합식 오류 · ' + recipe.id);
    pairs.add(key);
    const curseDesc = recipe.curseDesc.replaceAll('self_curse, ','').replaceAll('dot, ','');
    data.engravingsById[recipe.id] = { ...recipe, curseDesc, forbidden:true, tier:'forbidden', target:0 };
  }
  data.forbiddenFusions = f;
  data.engravingPromotions = {...p, scalingTable};
}

export function rankInfo(data, e) {
  const db = data.engravingsById[e.id];
  return db?.ranks?.[rankOf(e)-1] ?? db;
}

export function describeEngraving(data, e) {
  const db = data.engravingsById[e.id];
  if (!db || isForbidden(e)) return db;
  return { ...db, ...rankInfo(data,e), name: db.name + ' ' + rankName(e) };
}

export function benefit(data, e, field) {
  if (!e) return 0;
  const info = rankInfo(data, e);
  const n = (info?.benefit || info?.effect)?.[field] ?? 0;
  if (typeof n !== 'number' || e.state !== 'purified' || isForbidden(e)) return n;
  const rules = data.engravingPromotions.rules;
  if (rules.neverScaleFields.includes(field) || field === 'thirdSkillAp0LimitPerTurn' || field === 'thresholdHpPct') return n;
  const base = field.endsWith('Mult') ? 1 : 0;
  return base + (n - base) * rules.purifiedEffectivenessRatio;
}

export function curse(state, data, id, field) {
  const e = getAllEquippedEngravings(state).find(x => x.id === id && isCursePenaltyActive(state, data, x));
  return e ? rankInfo(data,e)?.penalty?.[field] ?? 0 : 0;
}

export function recoveryRate(state,data) {
  return ['pain_circuit','deaths_edge','ff_martyr_circuit'].reduce((v,id) =>
    v * (1 - curse(state,data,id,'healPenaltyPct') / 100), 1);
}

export function convertsMagic(state) {
  return findEquippedEngraving(state,'phys_convert') || findEquippedEngraving(state,'ff_blood_phys_breach');
}
