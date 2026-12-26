/**
 * Dedicated Detailed Character Stats Screen (스탯 상세):
 * Shows Lv/EXP progress, exact Base + Growth + Gear + Engraving breakdown table,
 * derived combat formulas (Mitigation %, Crit %, Dodge %, DoT resist), and active build loadout.
 */

import {
  FLOOR_IDS,
  getAllEquippedEngravings,
  getAllEquippedGear,
  getSealedCurseTarget,
  hasGear,
  isCommonEngraving,
} from '../engine/state.js';
import { getDetailedStatsBreakdown } from '../engine/stats.js';
import { SLOT_META_BY_KEY } from './gearSlots.js';

export function renderStatsView(container, state, data) {
  const bd = getDetailedStatsBreakdown(state, data);
  const { base, growth, gearBonus, engBonus, final: f, derived } = bd;
  const expPct = Math.min(100, Math.round((state.exp / derived.nextLevelExp) * 100));
  const hasRingSeal = hasGear(state, 'ring_abyss_seal');
  const sealedTarget = getSealedCurseTarget(state, data);

  const fmtSigned = (n) => (n > 0 ? `+${n}` : n < 0 ? `${n}` : '0');

  const equippedEngs = getAllEquippedEngravings(state);
  const engListHtml =
    equippedEngs.length === 0
      ? '<div class="muted">현재 장비에 전승된 각인이 없어. 공방에서 각인을 끼워 봐!</div>'
      : equippedEngs
          .map((e) => {
            const db = data.engravingsById[e.id];
            const isSealed = Boolean(sealedTarget && (e.uid != null && sealedTarget.uid != null ? e.uid === sealedTarget.uid : e === sealedTarget.eng));
            const sealBadge = isSealed ? ' <span class="badge b-shield">💍 페널티 봉인</span>' : '';
            const tag = db.mutated
              ? '<span class="badge b-overclock">★변이</span>'
              : isCommonEngraving(db)
                ? '<span class="badge b-good">✨기초</span>'
                : e.state === 'overcome'
                  ? '<span class="badge b-overclock">🌟해저주 100%</span>'
                  : e.state === 'purified'
                    ? '<span class="badge b-shield">💧정화 50%</span>'
                    : `<span class="badge b-curse">💜활성 (${e.progress || 0}/${db.target})</span>`;
            return `
              <div class="eng-slot-card state-${e.state}">
                <div class="row-between"><strong>${db.name}</strong><div>${tag}${sealBadge}</div></div>
                <div class="muted">${db.optDesc}</div>
              </div>
            `;
          })
          .join('');

  const ringSealHtml = !hasRingSeal
    ? ''
    : sealedTarget
      ? (() => {
          const gdb = data.gearsById[sealedTarget.gear.id];
          const slotLabel = SLOT_META_BY_KEY[gdb?.slot]?.label || sealedTarget.slotKey;
          return `<div class="gimmick-banner theme-tribunal" id="ui-ring-seal-info" style="margin-bottom: 8px;">💍 <strong>심연의 인장 반지 봉인 대상</strong>: ${slotLabel} [${gdb?.name || sealedTarget.gear.id}] ${sealedTarget.engIndex + 1}번 슬롯 · <strong>${sealedTarget.db.name}</strong> (페널티 무효 · 활성 저주 수 <strong>${f.activeCurses}개</strong> 유지)</div>`;
        })()
      : `<div class="gimmick-banner theme-tribunal" id="ui-ring-seal-info" style="margin-bottom: 8px;">💍 <strong>심연의 인장 반지</strong>: 봉인 대상 활성 저주 없음 (활성 저주 수 <strong>${f.activeCurses}개</strong>)</div>`;

  const gearSummary = getAllEquippedGear(state)
    .map((g) => {
      const gdb = data.gearsById[g.id];
      const ico = SLOT_META_BY_KEY[gdb?.slot]?.icon || '⚔️';
      const enh = Math.max(0, Math.trunc(Number(g.enhance) || 0));
      const enhTag = enh > 0 ? ` +${enh}` : '';
      const fracTag = g.fractured ? ' ⚠️ 균열' : '';
      return `<span class="badge ${g.fractured ? 'b-danger' : ''}">${ico} ${gdb?.name || g.id}${enhTag}${fracTag}</span>`;
    })
    .join('');

  const skillSummary = state.equippedSkills
    .map((id) => `<span class="badge b-shield">${data.skillsById[id]?.name || id}</span>`)
    .join('');

  const floorBadgesHtml = FLOOR_IDS.map((fId) => {
    if (fId === 'EX') {
      const d = state.exMaxDepth || 1;
      return `<span class="badge ${d > 1 ? 'b-curse' : ''}">EX 심도${d}</span>`;
    }
    const cleared = Boolean(state[`${fId.toLowerCase()}Cleared`]);
    return `<span class="badge ${cleared ? 'b-overclock' : ''}">${fId}${cleared ? ' ★' : ''}</span>`;
  }).join('');

  const resistTags = [
    f.plagueFixedDot ? '독 1고정' : `DoT ${f.dotResistPct}%`,
    f.cryoImmune ? '냉기면역' : null,
    f.silenceImmune ? '침묵면역' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  container.innerHTML = `
    <section class="card">
      <div class="card-head">
        <span>🧙‍♀️ 아카데미 수석 '젬쨩'</span>
        <div class="row-gap">
          ${state.endingCleared ? '<span class="badge b-overclock">🏆 엔딩 클리어</span>' : ''}
          <span class="badge b-overclock mono">Lv.${state.lv}</span>
        </div>
      </div>
      <div class="bar-box">
        <div class="bar-head"><span>경험치 (EXP)</span><span class="bar-val">${state.exp}/${derived.nextLevelExp} (${expPct}%)</span></div>
        <div class="bar-track"><div class="bar-fill fill-exp" style="width: ${expPct}%"></div></div>
      </div>
      <div class="status-row" style="margin-top: 8px;">
        <span class="badge ${f.activeCurses > 0 ? 'b-curse' : ''}">활성 저주 ${f.activeCurses}개</span>
        <span class="badge mono">연전 ${state.winStreak}연승</span>
        ${floorBadgesHtml}
      </div>
    </section>

    <section class="card">
      <div class="card-head">
        <span>📊 세부 능력치 분해</span>
        <span class="muted">기본 + 성장 + 장비 + 각인</span>
      </div>
      <table class="stat-table">
        <thead>
          <tr><th>스탯</th><th>기본</th><th>성장</th><th>장비</th><th>각인</th><th>최종</th></tr>
        </thead>
        <tbody>
          <tr><td>최대 HP</td><td class="mono">${base.maxHp}</td><td class="mono">${fmtSigned(growth.maxHp)}</td><td class="mono">${fmtSigned(gearBonus.maxHp)}</td><td class="mono">${[engBonus.maxHpFlat ? fmtSigned(engBonus.maxHpFlat) : '', engBonus.maxHpPct < 1 ? `×${engBonus.maxHpPct.toFixed(2)}` : ''].filter(Boolean).join(' ') || '—'}</td><td class="val-final">${f.maxHp}</td></tr>
          <tr><td>최대 MP</td><td class="mono">${base.maxMp}</td><td class="mono">${fmtSigned(growth.maxMp)}</td><td class="mono">${fmtSigned(gearBonus.maxMp)}</td><td class="mono">${engBonus.maxMpFlat ? fmtSigned(engBonus.maxMpFlat) : '—'}</td><td class="val-final">${f.maxMp}</td></tr>
          <tr><td>행동력(AP)</td><td class="mono">${base.ap}</td><td class="mono">+0</td><td class="mono">—</td><td class="mono">—</td><td class="val-final">${f.ap}</td></tr>
          <tr><td>마력 출력</td><td class="mono">${base.atk}</td><td class="mono">${fmtSigned(growth.atk)}</td><td class="mono">${fmtSigned(gearBonus.atk)}</td><td class="mono">${[engBonus.atkFlat ? fmtSigned(engBonus.atkFlat) : '', engBonus.atkPct < 1 ? `×${engBonus.atkPct.toFixed(2)}` : ''].filter(Boolean).join(' ') || '—'}</td><td class="val-final">${f.atk}</td></tr>
          <tr><td>연산력</td><td class="mono">${base.calc}</td><td class="mono">${fmtSigned(growth.calc)}</td><td class="mono">${fmtSigned(gearBonus.calc)}</td><td class="mono">${engBonus.calcFlat ? fmtSigned(engBonus.calcFlat) : '—'}</td><td class="val-final">${f.calc}</td></tr>
          <tr><td>민첩</td><td class="mono">${base.agi}</td><td class="mono">${fmtSigned(growth.agi)}</td><td class="mono">${fmtSigned(gearBonus.agi)}</td><td class="mono">${engBonus.agiFlat ? fmtSigned(engBonus.agiFlat) : '—'}</td><td class="val-final">${f.agi}</td></tr>
          <tr><td>내구(DEF)</td><td class="mono">${base.def}</td><td class="mono">${fmtSigned(growth.def)}</td><td class="mono">${fmtSigned(gearBonus.def)}</td><td class="mono">${fmtSigned(engBonus.defFlat)}</td><td class="val-final">${f.def}</td></tr>
        </tbody>
      </table>
    </section>

    <section class="card">
      <div class="card-head"><span>🧮 전투 공식 & 파생 수치</span></div>
      <div class="derived-grid">
        <div class="derived-box">
          <div class="derived-label">치명타율 / 배율</div>
          <div class="derived-val">${Math.round(f.critChance * 100)}% <span class="muted">×${f.critMultiplier.toFixed(1)}</span></div>
        </div>
        <div class="derived-box">
          <div class="derived-label">오버클럭 배율 / 회피율</div>
          <div class="derived-val">×${f.overclockMultiplier.toFixed(1)} <span class="muted">/ ${Math.round(f.dodgeChance * 100)}%</span></div>
        </div>
        <div class="derived-box">
          <div class="derived-label">최종 피격 배율 (DEF+저주)</div>
          <div class="derived-val">${(derived.effectiveIncomingRatio * 100).toFixed(1)}%</div>
        </div>
        <div class="derived-box">
          <div class="derived-label">내성 & 면역</div>
          <div class="derived-val" style="font-size: 12px;">${resistTags}</div>
        </div>
      </div>
    </section>

    <section class="card">
      <div class="card-head"><span>🧩 현재 장착 세팅</span></div>
      ${ringSealHtml}
      <div class="muted" style="margin-bottom: 4px;">장착 장비:</div>
      <div class="status-row" style="margin-bottom: 8px;">${gearSummary || '<span class="muted">없음</span>'}</div>
      <div class="muted" style="margin-bottom: 4px;">도서관 전투 술식:</div>
      <div class="status-row" style="margin-bottom: 8px;">${skillSummary}</div>
      <div class="muted" style="margin-bottom: 4px;">활성 각인 (${equippedEngs.length}개):</div>
      ${engListHtml}
    </section>
  `;
}
