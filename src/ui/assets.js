/**
 * Asset auto-fallback renderer adhering to DESIGN.md Section 7:
 * Supports all 5 Gem-chan moods + B1F, B2F, and Ambush monsters with bespoke SVG fallbacks.
 */

import { tacticalMonsterArt } from './tacticalArt.js';

const MOOD_META = {
  smug: { file: 'gemchan_smug.png', label: '우쭐', eye: 'smug', mouth: 'smirk', aura: '#e8be5a' },
  happy: { file: 'gemchan_confident.png', label: '득의', eye: 'happy', mouth: 'grin', aura: '#52cf8e' },
  confident: { file: 'gemchan_confident.png', label: '득의', eye: 'happy', mouth: 'grin', aura: '#52cf8e' },
  panic: { file: 'gemchan_panic.png', label: '당황', eye: 'wide', mouth: 'wavy', aura: '#e55b6d' },
  annoyed: { file: 'gemchan_annoyed.png', label: '툴툴', eye: 'glare', mouth: 'pout', aura: '#eea243' },
  overclock: { file: 'gemchan_overclock.png', label: '폭주', eye: 'star', mouth: 'grin', aura: '#4cc9c9' },
};

function gemchanSvg(mood) {
  const m = MOOD_META[mood] || MOOD_META.smug;
  const eyes =
    m.eye === 'wide'
      ? '<circle cx="24" cy="31" r="3.2" fill="#201926"/><circle cx="40" cy="31" r="3.2" fill="#201926"/><circle cx="25" cy="30" r="1.1" fill="#fff"/><circle cx="41" cy="30" r="1.1" fill="#fff"/>'
      : m.eye === 'happy'
        ? '<path d="M20 31 Q24 27 28 31" stroke="#201926" stroke-width="2.2" fill="none" stroke-linecap="round"/><path d="M36 31 Q40 27 44 31" stroke="#201926" stroke-width="2.2" fill="none" stroke-linecap="round"/>'
        : m.eye === 'glare'
          ? '<path d="M20 29 L28 31" stroke="#201926" stroke-width="2" stroke-linecap="round"/><circle cx="24" cy="32" r="2.1" fill="#201926"/><path d="M44 29 L36 31" stroke="#201926" stroke-width="2" stroke-linecap="round"/><circle cx="40" cy="32" r="2.1" fill="#201926"/>'
          : m.eye === 'star'
            ? '<path d="M24 27 L25.5 30.5 L29 31 L25.5 32.5 L24 36 L22.5 32.5 L19 31 L22.5 30.5 Z" fill="#4cc9c9"/><path d="M40 27 L41.5 30.5 L45 31 L41.5 32.5 L40 36 L38.5 32.5 L35 31 L38.5 30.5 Z" fill="#4cc9c9"/>'
            : '<path d="M20 30 Q24 28.5 28 30.5" stroke="#201926" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="24.5" cy="31.5" r="2" fill="#201926"/><path d="M36 30.5 Q40 28.5 44 30" stroke="#201926" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="39.5" cy="31.5" r="2" fill="#201926"/>';

  const mouth =
    m.mouth === 'wavy'
      ? '<path d="M27 40 Q30 37 32 40 Q34 43 37 40" stroke="#a63e52" stroke-width="2" fill="none" stroke-linecap="round"/>'
      : m.mouth === 'pout'
        ? '<path d="M28 40 Q32 37 36 40" stroke="#a63e52" stroke-width="2" fill="none" stroke-linecap="round"/>'
        : m.mouth === 'grin'
          ? '<path d="M27 38 Q32 44 37 38 Z" fill="#df6b8f"/>'
          : '<path d="M28 39 Q33 42 37 38" stroke="#a63e52" stroke-width="2" fill="none" stroke-linecap="round"/>';

  const sweat =
    m.eye === 'wide'
      ? '<path d="M46 21 C48 24 48 27 46 28 C44 27 44 24 46 21 Z" fill="#4cc9c9"/>'
      : '';

  return `<svg viewBox="0 0 64 64" aria-hidden="true">
    <defs>
      <radialGradient id="gbg-${mood}" cx="50%" cy="30%" r="70%">
        <stop offset="0%" stop-color="${m.aura}" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="#17141d" stop-opacity="1"/>
      </radialGradient>
    </defs>
    <rect width="64" height="64" rx="10" fill="url(#gbg-${mood})"/>
    <path d="M16 24 C7 28 6 44 12 54 C16 48 18 40 19 32 Z" fill="#e8c35f"/>
    <path d="M48 24 C57 28 58 44 52 54 C48 48 46 40 45 32 Z" fill="#e8c35f"/>
    <circle cx="16" cy="24" r="3.5" fill="#df6b8f"/>
    <circle cx="48" cy="24" r="3.5" fill="#df6b8f"/>
    <path d="M16 27 C16 14 23 10 32 10 C41 10 48 14 48 27 Z" fill="#f3d479"/>
    <ellipse cx="32" cy="33" rx="14" ry="13.5" fill="#fbe8d6"/>
    <path d="M17 25 L23 18 L27 25 L32 16 L37 25 L41 18 L47 25 L46 18 C40 12 24 12 18 18 Z" fill="#f3d479"/>
    <ellipse cx="21.5" cy="36" rx="2.8" ry="1.4" fill="#df6b8f" opacity="0.45"/>
    <ellipse cx="42.5" cy="36" rx="2.8" ry="1.4" fill="#df6b8f" opacity="0.45"/>
    ${eyes}
    ${mouth}
    ${sweat}
  </svg>`;
}

function mobSvg(mobId) {
  if (mobId === 'mirror_slime') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#161b20"/><path d="M12 48 C12 26 20 16 32 16 C44 16 52 26 52 48 Q32 54 12 48 Z" fill="#4cc9c9" opacity="0.85"/><polygon points="32,20 44,34 32,46 20,34" fill="#d8f9ff" opacity="0.5"/><circle cx="25" cy="34" r="2.8" fill="#12161b"/><circle cx="39" cy="34" r="2.8" fill="#12161b"/></svg>`;
  }
  if (mobId === 'rust_sentinel') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#211815"/><rect x="16" y="14" width="32" height="36" rx="6" fill="#6b5145" stroke="#eea243" stroke-width="2"/><rect x="21" y="25" width="22" height="6" rx="2" fill="#181210"/><circle cx="27" cy="28" r="2.2" fill="#eea243"/><circle cx="37" cy="28" r="2.2" fill="#eea243"/></svg>`;
  }
  if (mobId === 'mirror_warden') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1e1722"/><polygon points="32,8 50,24 44,52 20,52 14,24" fill="#3a4559" stroke="#e8be5a" stroke-width="2"/><polygon points="32,16 42,28 32,44 22,28" fill="#4cc9c9" opacity="0.72"/><circle cx="32" cy="29" r="4" fill="#fff"/></svg>`;
  }
  if (mobId === 'spore_vine') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#111d16"/><path d="M32 54 C24 42 20 30 28 18 C36 28 44 38 32 54 Z" fill="#3fa36d"/><circle cx="22" cy="24" r="6" fill="#52cf8e"/><circle cx="42" cy="28" r="7" fill="#df6b8f" opacity="0.85"/><circle cx="32" cy="18" r="5" fill="#e8be5a"/></svg>`;
  }
  if (mobId === 'corroded_homunculus') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#141c1a"/><path d="M24 12 H40 V22 L50 48 Q32 56 14 48 L24 22 Z" fill="#2c4f44" stroke="#52cf8e" stroke-width="2"/><circle cx="26" cy="36" r="3" fill="#e8be5a"/><circle cx="38" cy="36" r="3" fill="#e8be5a"/><path d="M26 44 Q32 40 38 44" stroke="#52cf8e" stroke-width="2" fill="none"/></svg>`;
  }
  if (mobId === 'vial_chimera') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1b151e"/><polygon points="14,48 22,16 32,26 42,16 50,48" fill="#4c3352" stroke="#eea243" stroke-width="2"/><circle cx="25" cy="34" r="3.5" fill="#52cf8e"/><circle cx="39" cy="34" r="3.5" fill="#e55b6d"/><path d="M22 44 H42" stroke="#e8be5a" stroke-width="2.5"/></svg>`;
  }
  if (mobId === 'boss_venoma') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#131f1a"/><polygon points="32,6 42,20 56,22 45,34 48,50 32,42 16,50 19,34 8,22 22,20" fill="#2f664b" stroke="#e8be5a" stroke-width="2"/><circle cx="32" cy="30" r="10" fill="#df6b8f"/><circle cx="28" cy="29" r="2.2" fill="#fff"/><circle cx="36" cy="29" r="2.2" fill="#fff"/></svg>`;
  }
  if (mobId === 'mimic_greed') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#21161d"/><rect x="12" y="20" width="40" height="28" rx="4" fill="#6b3e2e" stroke="#e8be5a" stroke-width="2"/><path d="M14 34 L20 28 L26 34 L32 28 L38 34 L44 28 L50 34" stroke="#fff" stroke-width="2.5" fill="none"/><circle cx="24" cy="25" r="2.5" fill="#e55b6d"/><circle cx="40" cy="25" r="2.5" fill="#e55b6d"/></svg>`;
  }
  if (mobId === 'gremlin_thief') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1d1a14"/><polygon points="8,18 24,24 18,32" fill="#c29132"/><polygon points="56,18 40,24 46,32" fill="#c29132"/><circle cx="32" cy="34" r="14" fill="#a87c2d"/><circle cx="26" cy="32" r="2.6" fill="#4cc9c9"/><circle cx="38" cy="32" r="2.6" fill="#4cc9c9"/><circle cx="46" cy="46" r="6" fill="#e8be5a"/></svg>`;
  }
  if (mobId === 'curse_mass') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1c1118"/><circle cx="32" cy="34" r="18" fill="#401a2d" stroke="#df6b8f" stroke-width="2"/><circle cx="25" cy="30" r="3" fill="#e8be5a"/><circle cx="39" cy="30" r="3" fill="#e8be5a"/><circle cx="32" cy="40" r="2.5" fill="#e55b6d"/></svg>`;
  }
  if (mobId === 'mana_leech') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#191510"/><path d="M12 40 C16 20 40 16 52 34 C44 48 22 50 12 40 Z" fill="#4f3b6b" stroke="#4cc9c9" stroke-width="2"/><circle cx="44" cy="32" r="5" fill="#121017" stroke="#e8be5a" stroke-width="2"/><circle cx="44" cy="32" r="2" fill="#e55b6d"/></svg>`;
  }
  if (mobId === 'overvolt_drone') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1d1610"/><circle cx="32" cy="32" r="18" fill="#4d3d28" stroke="#eea243" stroke-width="2.5" stroke-dasharray="6 3"/><circle cx="32" cy="32" r="9" fill="#e55b6d"/><path d="M32 10 V18 M32 46 V54 M10 32 H18 M46 32 H54" stroke="#e8be5a" stroke-width="3"/></svg>`;
  }
  if (mobId === 'reactor_overseer') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1c1610"/><polygon points="32,8 52,22 46,52 18,52 12,22" fill="#523f2a" stroke="#eea243" stroke-width="2"/><rect x="20" y="24" width="24" height="8" rx="3" fill="#14100b"/><circle cx="27" cy="28" r="2.5" fill="#4cc9c9"/><circle cx="37" cy="28" r="2.5" fill="#4cc9c9"/></svg>`;
  }
  if (mobId === 'boss_proto03') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1a140e"/><circle cx="32" cy="32" r="22" fill="none" stroke="#eea243" stroke-width="2" stroke-dasharray="8 4"/><polygon points="32,12 48,32 32,52 16,32" fill="#3a2c1c" stroke="#e8be5a" stroke-width="2"/><circle cx="32" cy="32" r="8" fill="#4cc9c9"/><circle cx="32" cy="32" r="3.5" fill="#fff"/></svg>`;
  }
  if (mobId === 'frost_skeleton') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#101a20"/><circle cx="32" cy="28" r="14" fill="#cce9f2" stroke="#4cc9c9" stroke-width="2"/><circle cx="26" cy="27" r="3.2" fill="#132530"/><circle cx="38" cy="27" r="3.2" fill="#132530"/><circle cx="26" cy="27" r="1.2" fill="#4cc9c9"/><circle cx="38" cy="27" r="1.2" fill="#4cc9c9"/><rect x="23" y="42" width="18" height="8" rx="2" fill="#a8d5e3"/></svg>`;
  }
  if (mobId === 'ice_golem') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#0e1820"/><polygon points="32,8 52,20 48,50 16,50 12,20" fill="#2c637a" stroke="#9be7f2" stroke-width="2"/><polygon points="32,14 44,24 38,44 26,44 20,24" fill="#4cc9c9" opacity="0.5"/><circle cx="26" cy="28" r="2.5" fill="#fff"/><circle cx="38" cy="28" r="2.5" fill="#fff"/></svg>`;
  }
  if (mobId === 'boss_glacia') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#0e1922"/><polygon points="32,6 38,20 54,18 42,30 52,46 36,42 32,56 28,42 12,46 22,30 10,18 26,20" fill="#285c75" stroke="#9be7f2" stroke-width="1.8"/><circle cx="32" cy="30" r="10" fill="#d8f5fc"/><circle cx="28" cy="29" r="2.2" fill="#183446"/><circle cx="36" cy="29" r="2.2" fill="#183446"/></svg>`;
  }
  if (mobId === 'gravity_eye') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#151021"/><ellipse cx="32" cy="32" rx="24" ry="12" fill="none" stroke="#b983ff" stroke-width="2" transform="rotate(-18 32 32)"/><circle cx="32" cy="32" r="14" fill="#2c1d45" stroke="#e8be5a" stroke-width="2"/><circle cx="32" cy="32" r="6" fill="#4cc9c9"/><circle cx="32" cy="32" r="2.5" fill="#110b1c"/></svg>`;
  }
  if (mobId === 'rift_hound') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#161124"/><polygon points="14,16 26,24 20,38" fill="#5e3d8f"/><polygon points="50,16 38,24 44,38" fill="#5e3d8f"/><polygon points="18,32 32,18 46,32 38,50 26,50" fill="#3a2459" stroke="#b983ff" stroke-width="2"/><circle cx="26" cy="32" r="2.8" fill="#e8be5a"/><circle cx="38" cy="32" r="2.8" fill="#e8be5a"/><path d="M25 42 L32 46 L39 42" stroke="#fff" stroke-width="2" fill="none"/></svg>`;
  }
  if (mobId === 'boss_gravion') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#130d20"/><ellipse cx="32" cy="32" rx="26" ry="9" fill="none" stroke="#e8be5a" stroke-width="2" transform="rotate(-25 32 32)"/><ellipse cx="32" cy="32" rx="26" ry="9" fill="none" stroke="#b983ff" stroke-width="2" transform="rotate(25 32 32)"/><circle cx="32" cy="32" r="13" fill="#1e1233" stroke="#e8be5a" stroke-width="2"/><circle cx="32" cy="32" r="6" fill="#df6b8f"/></svg>`;
  }
  if (mobId === 'curse_wraith') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#0f1722"/><path d="M16 52 C14 30 20 14 32 14 C44 14 50 30 48 52 L40 46 L32 52 L24 46 Z" fill="#2c2445" stroke="#df6b8f" stroke-width="2"/><circle cx="26" cy="29" r="3" fill="#e8be5a"/><circle cx="38" cy="29" r="3" fill="#e8be5a"/></svg>`;
  }
  if (mobId === 'mirror_wisp') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#0f1a24"/><polygon points="32,8 50,32 32,56 14,32" fill="#234866" stroke="#7fd6f5" stroke-width="2"/><polygon points="32,16 42,32 32,48 22,32" fill="#a8ebff" opacity="0.6"/><circle cx="32" cy="32" r="4" fill="#fff"/></svg>`;
  }
  if (mobId === 'boss_mirage') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#0d1824"/><circle cx="20" cy="32" r="10" fill="#2b5575" opacity="0.5"/><circle cx="44" cy="32" r="10" fill="#2b5575" opacity="0.5"/><path d="M22 18 L32 8 L42 18 L46 48 Q32 56 18 48 Z" fill="#1f3b57" stroke="#7fd6f5" stroke-width="2"/><circle cx="28" cy="30" r="2.4" fill="#e8be5a"/><circle cx="36" cy="30" r="2.4" fill="#e8be5a"/></svg>`;
  }
  if (mobId === 'ash_pyro') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#21120e"/><path d="M32 8 C46 22 50 38 44 50 Q32 56 20 50 C14 38 18 22 32 8 Z" fill="#b83b24" stroke="#eea243" stroke-width="2"/><path d="M32 20 C39 30 40 40 32 48 C24 40 25 30 32 20 Z" fill="#f7c85c"/><circle cx="27" cy="36" r="2.4" fill="#1c0d0a"/><circle cx="37" cy="36" r="2.4" fill="#1c0d0a"/></svg>`;
  }
  if (mobId === 'furnace_guard') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#21130e"/><rect x="12" y="12" width="40" height="40" rx="8" fill="#4f291c" stroke="#eea243" stroke-width="2.5"/><rect x="19" y="24" width="26" height="14" rx="2" fill="#1c0e0a"/><path d="M22 31 H42" stroke="#ff6b3d" stroke-width="3"/><circle cx="26" cy="31" r="2.4" fill="#ffe17d"/><circle cx="38" cy="31" r="2.4" fill="#ffe17d"/></svg>`;
  }
  if (mobId === 'boss_inferno') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#240f0b"/><polygon points="32,4 42,16 58,18 48,32 56,48 40,48 32,60 24,48 8,48 16,32 6,18 22,16" fill="#7d2015" stroke="#ff823a" stroke-width="2"/><circle cx="32" cy="32" r="13" fill="#ff5526"/><circle cx="32" cy="32" r="7" fill="#ffe87d"/></svg>`;
  }
  if (mobId === 'bell_silencer') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#16171d"/><path d="M22 18 C22 12 42 12 42 18 L48 44 H16 Z" fill="#525a6e" stroke="#d5dce8" stroke-width="2"/><circle cx="32" cy="48" r="5" fill="#e8be5a"/><path d="M18 18 L46 46" stroke="#e55b6d" stroke-width="2.5"/></svg>`;
  }
  if (mobId === 'formula_cutter') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#15161c"/><path d="M14 14 L50 50 M50 14 L14 50" stroke="#d5dce8" stroke-width="4" stroke-linecap="round"/><circle cx="32" cy="32" r="10" fill="#2c3140" stroke="#e55b6d" stroke-width="2"/><circle cx="32" cy="32" r="3.5" fill="#e55b6d"/></svg>`;
  }
  if (mobId === 'boss_inquisitor') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#14151c"/><polygon points="32,6 52,22 46,54 18,54 12,22" fill="#2b2f3d" stroke="#e8be5a" stroke-width="2"/><path d="M20 26 H44 M32 16 V48" stroke="#d5dce8" stroke-width="2.2"/><circle cx="25" cy="31" r="2.6" fill="#e55b6d"/><circle cx="39" cy="31" r="2.6" fill="#e55b6d"/></svg>`;
  }
  if (mobId === 'gold_slime') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1f1a0f"/><path d="M12 48 C12 24 20 14 32 14 C44 14 52 24 52 48 Q32 54 12 48 Z" fill="#f3c548" stroke="#fff3b0" stroke-width="2"/><circle cx="25" cy="34" r="2.8" fill="#241c0d"/><circle cx="39" cy="34" r="2.8" fill="#241c0d"/><path d="M22 21 L26 25 M42 21 L38 25" stroke="#fff" stroke-width="2"/></svg>`;
  }
  if (mobId === 'gemchan_doppel') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1a1124"/><path d="M16 24 C7 28 6 44 12 54 C16 48 18 40 19 32 Z" fill="#c79cf2"/><path d="M48 24 C57 28 58 44 52 54 C48 48 46 40 45 32 Z" fill="#c79cf2"/><circle cx="16" cy="24" r="3.5" fill="#4cc9c9"/><circle cx="48" cy="24" r="3.5" fill="#4cc9c9"/><ellipse cx="32" cy="33" rx="14" ry="13.5" fill="#e9dcf5"/><circle cx="25" cy="31" r="2.5" fill="#e55b6d"/><circle cx="39" cy="31" r="2.5" fill="#e55b6d"/><path d="M27 39 Q32 43 37 38" stroke="#823466" stroke-width="2" fill="none"/></svg>`;
  }
  if (mobId === 'scale_knight') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1e1a10"/><polygon points="32,8 48,22 44,54 20,54 16,22" fill="#5e4b21" stroke="#f0c85c" stroke-width="2"/><path d="M16 26 H48 M32 14 V46" stroke="#f0c85c" stroke-width="2"/><circle cx="20" cy="33" r="4" fill="#d4a438"/><circle cx="44" cy="33" r="4" fill="#d4a438"/></svg>`;
  }
  if (mobId === 'gold_automaton') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1f190e"/><rect x="14" y="14" width="36" height="36" rx="8" fill="#6b511b" stroke="#ffd86b" stroke-width="2.2"/><path d="M32 14 V50" stroke="#1f190e" stroke-width="2"/><circle cx="24" cy="30" r="3.5" fill="#4cc9c9"/><circle cx="40" cy="30" r="3.5" fill="#e55b6d"/><path d="M22 42 H42" stroke="#ffd86b" stroke-width="2.5"/></svg>`;
  }
  if (mobId === 'boss_axiom') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1e170a"/><circle cx="32" cy="32" r="24" fill="none" stroke="#ffd86b" stroke-width="2" stroke-dasharray="6 3"/><polygon points="32,6 54,32 32,58 10,32" fill="#4a3813" stroke="#ffd86b" stroke-width="2"/><path d="M14 32 H50" stroke="#fff3b0" stroke-width="2"/><circle cx="32" cy="32" r="7" fill="#ffd86b"/><circle cx="32" cy="32" r="3" fill="#fff"/></svg>`;
  }
  if (mobId === 'bug_apostle') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#180d1d"/><polygon points="32,10 50,24 44,52 20,52 14,24" fill="#3b174a" stroke="#ff5fa2" stroke-width="2"/><path d="M20 26 L44 26 M18 36 L46 36" stroke="#4cc9c9" stroke-width="2" stroke-dasharray="4 3"/><circle cx="25" cy="30" r="2.8" fill="#ff5fa2"/><circle cx="39" cy="30" r="2.8" fill="#4cc9c9"/></svg>`;
  }
  if (mobId === 'boss_omega_bug') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#12091c"/><circle cx="32" cy="32" r="24" fill="none" stroke="#ff5fa2" stroke-width="2.5" stroke-dasharray="7 3"/><circle cx="32" cy="32" r="17" fill="#2c1040" stroke="#4cc9c9" stroke-width="2"/><path d="M22 44 C16 36 18 20 32 20 C46 20 48 36 42 44" stroke="#ffd86b" stroke-width="3.5" fill="none"/><path d="M18 44 H27 M37 44 H46" stroke="#ffd86b" stroke-width="3.5"/><circle cx="32" cy="31" r="4.5" fill="#ff5fa2"/></svg>`;
  }
  if (mobId === 'ex_rift_stalker') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#0d0e21"/><polygon points="32,6 52,28 40,56 24,56 12,28" fill="#1f2354" stroke="#80e8ff" stroke-width="2"/><polygon points="32,16 42,32 32,48 22,32" fill="#b983ff" opacity="0.75"/><circle cx="26" cy="29" r="2.5" fill="#fff"/><circle cx="38" cy="29" r="2.5" fill="#fff"/></svg>`;
  }
  if (mobId === 'ex_eternal_warden') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#0b0c1f"/><rect x="20" y="6" width="24" height="52" rx="4" fill="#232054" stroke="#ffd86b" stroke-width="2"/><ellipse cx="32" cy="32" rx="25" ry="10" fill="none" stroke="#80e8ff" stroke-width="2" transform="rotate(-18 32 32)"/><circle cx="32" cy="26" r="5" fill="#80e8ff"/><circle cx="32" cy="40" r="4" fill="#ff5fa2"/></svg>`;
  }
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" fill="#1c1917"/><polygon points="10,24 22,26 18,34" fill="#6d9954"/><polygon points="54,24 42,26 46,34" fill="#6d9954"/><circle cx="32" cy="34" r="15" fill="#77a65c"/><circle cx="26" cy="32" r="2.8" fill="#e55b6d"/><circle cx="38" cy="32" r="2.8" fill="#e55b6d"/><path d="M25 41 L29 38 L32 41 L35 38 L39 41" stroke="#1c1917" stroke-width="2" fill="none"/></svg>`;
}

let assetConfig = { autoProbe: false, portraits: {}, mobs: {} };
const loadedAssetCache = new Set();
const missingAssetCache = new Set();

export function configureAssetManifest(manifest) {
  if (manifest && typeof manifest === 'object') {
    assetConfig = {
      autoProbe: Boolean(manifest.autoProbe),
      portraits: manifest.portraits || {},
      mobs: manifest.mobs || {},
    };
  }
}

function tryUpgradeWithPng(src, alt, onLoaded) {
  if (!src || missingAssetCache.has(src)) return;
  if (loadedAssetCache.has(src)) {
    const img = new Image();
    img.alt = alt;
    img.src = src;
    onLoaded(img);
    return;
  }
  const img = new Image();
  img.alt = alt;
  img.onload = () => {
    loadedAssetCache.add(src);
    onLoaded(img);
  };
  img.onerror = () => {
    missingAssetCache.add(src);
  };
  img.src = src;
}

export function renderGemAvatar(container, mood = 'smug') {
  const m = MOOD_META[mood] || MOOD_META.smug;
  container.innerHTML = `
    <div class="avatar-media" style="width:100%;height:100%">${gemchanSvg(mood)}</div>
    <span class="gem-mood-tag" id="gem-mood">${m.label}</span>
  `;

  const mappedFile = assetConfig.portraits?.[mood] || (assetConfig.autoProbe ? m.file : null);
  if (!mappedFile) return;

  const src = mappedFile.startsWith('./') || mappedFile.startsWith('/')
    ? mappedFile
    : `./assets/portraits/${mappedFile}`;
  tryUpgradeWithPng(src, `젬쨩 (${m.label})`, (img) => {
    const slot = container.querySelector('.avatar-media');
    if (slot) {
      slot.innerHTML = '';
      slot.appendChild(img);
    }
  });
}

export function renderMobArtHtml(mobId, name) {
  return `<div class="mob-art" data-mob-art="${mobId}" title="${name}">${tacticalMonsterArt(mobId) || mobSvg(mobId)}</div>`;
}

export function hydrateMobArt(rootEl) {
  rootEl.querySelectorAll('[data-mob-art]').forEach((el) => {
    const mobId = el.getAttribute('data-mob-art');
    const mappedFile = assetConfig.mobs?.[mobId] || (assetConfig.autoProbe ? `${mobId}.png` : null);
    if (!mappedFile) return;

    const src = mappedFile.startsWith('./') || mappedFile.startsWith('/')
      ? mappedFile
      : `./assets/mobs/${mappedFile}`;
    tryUpgradeWithPng(src, el.getAttribute('title') || mobId, (img) => {
      el.innerHTML = '';
      el.appendChild(img);
    });
  });
}
