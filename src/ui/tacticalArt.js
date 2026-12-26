/* Small, self-contained SVG bestiary. No external fonts, sprite requests or duplicated SVG IDs. */
const dark = '#131523';
const white = '#fff3cf';
const path = (d, fill, stroke = 'none', width = 2) =>
  `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
const line = (d, stroke, width) => path(d, 'none', stroke, width);
const dot = (x, y, r, color) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
const mirror = part => part + `<g transform="translate(64 0) scale(-1 1)">${part}</g>`;
const radial = (part, n) => Array.from({length:n}, (_,i) =>
  `<g transform="rotate(${i * 360 / n} 32 32)">${part}</g>`).join('');
const eyes = (color, y = 32, distance = 7) => mirror(dot(32-distance, y, 2.8, color));
const gem = (x, y, r, color, edge = white) =>
  path(`M${x} ${y-r} l${r*.75} ${r} -${r*.75} ${r} -${r*.75} -${r} Z`, color, edge, 1.3);
const hood = (color, glow) =>
  path('M14 52Q8 20 32 11Q56 20 50 52L32 44Z', color, glow) +
  path('M17 31L32 22 47 31Q45 48 32 49Q19 48 17 31Z',dark) +
  mirror(line('M22 32L28 35',glow,3)) + gem(32,48,6,glow);
const legs = color => mirror(line('M18 26L9 23 7 17M19 33L9 35 6 40M18 40L12 48 13 53',color,3));

const art = {
  chaser_b1f_warden_hound: () =>
    mirror(path('M32 20L11 7 13 35 8 42 26 53 32 52','#98564d','#fbbe86')+
      path('M15 16L19 29 25 23Z',dark)+line('M17 32L26 35','#ffeca3',3))+
    path('M20 41H44L39 55H25Z',dark)+mirror(path('M20 40H27L24 50Z',white))+dot(32,40,4,'#ff916e'),
  chaser_b2f_spore_stalker: () =>
    hood('#35614f','#8ee882')+mirror(path('M12 44L4 12 20 38 23 54Z','#80bda1',white)+
      dot(15,41,4,'#ec966c')+dot(22,18,6,'#ff8d83'))+dot(32,11,8,'#f2d082'),
  chaser_b3f_breaker_knight: () =>
    hood('#334760','#73caed')+mirror(path('M22 26L7 11 9 32 19 36Z','#406c9c','#a6daf5'))+
    path('M32 4L24 18 32 17 29 31 43 12 35 13 40 4Z','#ffe078')+line('M8 40L14 45 10 49 19 55','#ffe078',3),
  chaser_b4f_overdue_hunter: () =>
    mirror(gem(15,22,16,'#4778b1','#cdfaff'))+hood('#7786b1','#cbf8ff')+
    mirror(path('M32 46Q21 38 10 41L12 54Q23 52 32 58Z','#496a87','#adf2ff'))+gem(32,47,5,'#89f8ff'),
  chaser_b5f_orbit_reaper: () =>
    radial(gem(32,9,6,'#bc7dff'),5)+hood('#372d67','#ccb4ff')+
    line('M8 46Q24 60 54 24M7 24Q30 57 55 46','#9d7cf4',3)+gem(32,18,9,'#632799'),
  chaser_b6f_drowned_shadow: () =>
    mirror(path('M31 16Q10 5 7 44L17 39 12 54 26 41Z','#294760','#66cec7'))+
    hood('#264559','#75bdde')+line('M5 48Q14 43 25 49T57 47','#9dfafa',3)+dot(49,12,5,'#7be3ed')+dot(55,23,3,'#6e9ef0'),
  chaser_b7f_slag_executioner: () =>
    mirror(path('M31 36L17 10 16 28 5 13Q4 46 20 51L32 47Z','#b44333','#f49343'))+
    hood('#663333','#fd824a')+gem(32,15,10,'#ffae46')+line('M13 42L24 54H41L51 43','#ffde7e',4),
  chaser_b8f_silent_inquisitor: () =>
    hood('#4f537b','#d2c9ed')+mirror(path('M23 28L15 8Q9 30 4 34L17 38Z','#806c9e','#dfbc8f'))+
    line('M23 42L42 37M25 37L39 43','#ff967f',2.5)+gem(32,17,10,'#bba3f5'),
  chaser_b9f_gilded_bailiff: () =>
    hood('#745333','#edca74')+mirror(line('M28 16H11L5 36H17L11 16','#ffd86d')+
      path('M3 36H19Q11 49 3 36Z','#ffc454'))+gem(32,16,11,'#bd8945')+line('M20 52L32 57 44 52','#f2b24c',3),
  chaser_b10f_kernel_reaper: () =>
    mirror(path('M32 17L11 5 14 23 7 32 18 50 32 57Z','#412648','#fb5b99'))+
    hood('#261734','#ff5b95')+gem(32,17,12,'#b43262','#7cf4fa')+
    line('M7 25H20M44 45H57M11 50H17M45 14H51','#68dfea',3),

  shard_mole: () =>
    path('M9 48Q15 19 32 17Q49 19 55 48Z','#ae7757','#ebb971') +
    mirror(path('M8 52Q9 32 22 39L22 50 18 44 14 52 13 44Z',white)) +
    eyes(dark,29,9) + dot(32,37,6,'#f48c99') + gem(32,15,10,'#58bebe'),
  mirror_moth: () =>
    mirror(path('M29 28Q3 2 6 20Q6 34 16 33Q2 53 23 50L32 33Z','#477697','#97f2ff') +
      gem(16,24,6,'#ae99ee') + dot(18,43,3,'#94eaff') + line('M31 23Q30 13 23 10','#ccfaff')) +
    path('M32 17Q43 28 32 53Q21 28 32 17Z','#f6de89'),
  chain_winch: () =>
    legs('#9aa1b3') + mirror(path('M17 31Q1 26 9 9L15 20 22 9Q27 27 17 31Z','#be7042','#ffcd7a')) +
    path('M14 34L25 25H39L50 34 44 48H20Z','#63708a','#adbcd0') + eyes(white,33) +
    mirror(dot(27,44,5,dark)+dot(27,44,2.5,'#97a1b2')),
  boss_mirror_glazier: () =>
    hood('#45516f','#92f1ef') + mirror(gem(13,20,10,'#4daac6') + gem(11,42,6,'#6dcac9')) +
    gem(32,15,11,'#ffd169'),
  rot_dandelion: () =>
    path('M30 52Q15 54 9 36Q25 39 31 47Q42 38 54 39Q49 56 30 52Z','#59c689') +
    line('M32 53V22','#8ee5b0',4) + `<g transform="translate(0 -8)">` +
    radial(line('M32 29V17','#f985a2')+dot(32,16,4,'#ff8a96'),10) + dot(32,32,10,'#8a2a54') +
    eyes(white,32,4) + '</g>',
  alembic_snail: () =>
    line('M44 48Q24 53 8 46M45 47Q53 42 51 33','#91d8a8',10) +
    path('M12 16Q35 2 43 25Q48 46 29 47Q4 50 12 16Z','#275d59','#66dda2') +
    line('M38 28Q32 13 21 23Q11 36 26 39Q36 39 31 30L26 30','#d1f673',3) +
    line('M48 33L45 20M54 33L57 18','#9bd97c') + dot(45,20,3,white)+dot(57,18,3,white),
  graft_mantis: () =>
    mirror(path('M24 35L8 19 9 45 22 52 15 42 15 34Z','#5bab78','#c2ec85')+
      line('M28 19L19 7','#81cf8d')) +
    path('M24 22H40L37 49L32 56 27 49Z','#337c67','#8bd796') +
    path('M14 18L32 14 50 18 32 35Z','#a0d786')+eyes('#6f2551',22,10),
  boss_briar_queen: () =>
    hood('#316d59','#8ae1a1') +
    mirror(path('M8 15L18 19 15 28 21 35 11 45 14 34 8 29 13 24Z','#9ddd7c')+
      dot(20,16,6,'#ed587b')) + gem(32,14,10,'#e94470'),
  coil_lamprey: () =>
    line('M36 20Q58 14 52 37Q44 56 17 47Q5 43 10 57','#3d627e',10)+
    line('M36 20Q58 14 52 37Q44 56 17 47Q5 43 10 57','#8dd3dc',3)+
    dot(24,25,17,'#f3ba57')+dot(24,25,13,dark)+
    `<g transform="translate(-8 -7)">${radial(path('M29 20H35L32 27Z',white),8)}</g>` + dot(24,25,4,'#fe7a55'),
  fuse_lantern: () =>
    line('M31 19Q28 9 44 12','#b99156',3)+gem(45,11,6,'#ff7549')+
    path('M17 21H47L52 37 44 48H20L12 37Z','#d6813c','#ffd469')+
    path('M21 16H43V22H21ZM23 48H41V53H23Z','#9397ad')+
    eyes(dark,33)+path('M28 40H36L32 44Z',dark),
  relay_heron: () =>
    path('M19 53L34 42Q15 39 18 24Q23 6 45 14L41 24Q22 23 35 32Q54 41 42 53Z','#69b3cb','#b1e6f9')+
    path('M39 18L61 26 39 24Z','#fdc75c') +dot(35,18,3,dark)+
    path('M10 9L25 16 20 22Z','#f1c577')+line('M36 42L17 30 10 35','#eec370',3),
  boss_dynamo: () =>
    radial(path('M23 9L36 5 42 17 32 12 25 20Z','#8db2c7'),6)+
    dot(32,32,17,'#2c5069')+dot(32,32,13,dark)+
    path('M38 14L18 35H30L25 51 46 28H34Z','#ffc95e',white),
  rime_owl: () =>
    path('M9 9L27 18H37L55 9 50 36Q46 51 32 54Q18 51 14 36Z','#759acf','#caecfc')+
    mirror(dot(23,30,9,'#deefff')+dot(23,30,5,dark)+dot(24,29,2,white))+
    path('M27 37L32 44 37 37Z','#fed887') + gem(32,17,6,'#adf9f3'),
  icebound_beetle: () =>
    legs('#7ccce9')+path('M15 27L32 18 49 27 46 49 32 56 18 49Z','#528dc5','#adeafe')+
    line('M32 54V33L16 27M32 33L48 27','#bcfeff')+
    path('M20 19L28 17 25 5 32 10 39 5 36 17 44 19 32 31Z','#85e5ea')+eyes(dark,22,6),
  boss_snowbinder: () =>
    hood('#5276b1','#a3deff')+
    mirror(path('M7 41Q22 40 32 47V56Q19 50 7 51Z','#9ccaf9',white))+
    line('M32 5V24M24 10L40 20M24 20L40 10','#c9faff',3),
  orbit_urchin: () =>
    radial(path('M26 22L32 5 38 22Z','#ce9cf7'),10)+dot(32,32,17,'#594687')+
    gem(32,32,10,'#f3be86')+line('M32 28V36',dark,3),
  rift_lynx: () =>
    path('M10 9L26 21H38L54 9 51 30 57 37 47 38 52 44 32 53 12 44 17 38 7 37 13 30Z','#6e589d','#c6aefa')+
    mirror(path('M18 30L29 33 25 37Z','#96f8ec'))+path('M28 39H36L32 43Z',white)+
    gem(32,22,6,'#ed97c7'),
  tide_pendulum: () =>
    path('M32 5L45 28 39 47 32 56 25 47 19 28Z','#6954a1','#b5a3ff')+
    dot(32,36,14,'#e2ba6f')+dot(32,36,11,dark)+line('M32 28V36L39 38',white,3)+
    line('M8 31Q7 50 17 51M48 13Q60 24 56 38','#96d9eb'),
  boss_eclipse: () =>
    dot(32,30,24,'#ffda88')+dot(37,25,21,dark)+
    path('M10 31Q30 18 54 31L45 43 32 35 19 43Z','#7758aa','#d3acff')+
    eyes(white,32,10)+gem(32,19,7,'#ffcc89'),
  abyss_piper: () =>
    hood('#23486b','#74c7d4')+line('M35 38L9 52','#eac083',6)+
    dot(25,43,1.8,dark)+dot(18,47,1.8,dark)+dot(45,10,4,'#6acddb')+dot(53,16,2,'#83cfed'),
  mirror_carp: () =>
    path('M6 33Q19 13 42 26L56 16 52 32 56 47 42 38Q19 50 6 33Z','#5392ab','#aaf3f1')+
    path('M16 23L35 12 32 24ZM20 43L34 51 33 42Z','#829add')+
    dot(17,31,3,white)+gem(31,32,7,'#90dfd3'),
  boss_tideweaver: () =>
    mirror(line('M8 42Q28 11 45 15M8 32Q43 54 52 46','#65cfd6'))+
    hood('#39557f','#a0cefb')+mirror(gem(12,36,7,'#6edace'))+
    path('M19 19L18 8 27 14 32 5 37 14 46 8 45 19Z','#87e2e6'),
  cinder_leecher: () =>
    path('M53 13Q64 45 43 47Q18 46 17 31L28 26Q33 38 47 35Q55 32 53 13Z','#b64f38','#ef9568')+
    dot(21,25,14,'#ea7c48')+dot(16,23,3,dark)+dot(27,23,3,dark)+
    path('M11 43L28 35 21 55Z','#ffd371')+dot(43,40,3,'#ffcf73'),
  forge_armadillo: () =>
    path('M7 44Q8 9 35 12Q58 17 55 46Z','#794553','#f19a64')+
    line('M20 18Q39 26 33 45M32 13Q52 26 46 45','#f1b06a',3)+
    path('M6 45L18 31 28 47Z','#e17948',white)+dot(18,40,2.5,dark),
  boss_foundry: () =>
    path('M32 5Q32 19 44 23L46 14Q65 44 32 56Q1 48 15 18L19 29Z','#d74b46','#ffa05d')+
    path('M32 17L44 38 32 52 20 38Z','#ffcc70')+gem(32,37,7,'#da4446'),
  mute_cricket: () =>
    legs('#b794d1')+path('M22 21L32 17 42 21 44 41 32 54 20 41Z','#69528b','#c59ddc')+
    mirror(line('M27 21Q21 5 10 12','#e5c8e3'))+eyes(white,27)+
    line('M26 36L38 44M26 44L38 36','#ecc6fb',3),
  thread_shear: () =>
    hood('#6c547a','#eda2b6')+
    mirror(dot(22,49,7,'#fbcc7d')+dot(22,49,4,dark)+line('M25 45L49 23','#ccd5f2',3))+
    dot(32,39,3,'#d18cad'),
  quiet_bat: () =>
    mirror(path('M31 30L16 14Q4 20 5 44Q14 32 22 45L32 36Z','#9181b1','#e5cff5'))+
    path('M19 15L28 22H36L45 15 42 39 32 49 22 39Z','#f1edf6')+eyes('#432948',31,6),
  boss_conductor: () =>
    hood('#64477a','#f89eca')+path('M17 19L19 6H45L47 19ZM12 18H52V22H12Z','#c6aedc')+
    line('M38 51L57 15',white,3)+dot(57,15,3,'#ffb685'),
  gilt_auditor: () =>
    path('M12 48L15 17 32 8 49 17 52 48 32 55Z','#7d5932','#f1c46d')+
    path('M17 24H47L43 34H21Z',dark)+eyes('#ffd872',29)+
    line('M49 45L43 36','#efd6ac',4)+
    '<circle cx="38" cy="29" r="9" stroke="#fbe5bc" stroke-width="3" fill="none"/>',
  bimetal_judge: () =>
    path('M10 16L32 10V54L14 42Z','#deb561')+path('M54 16L32 10V54L50 42Z','#b8d4ee')+
    mirror(path('M16 24L27 29 22 34Z',dark))+gem(32,15,8,'#8f6341'),
  boss_cartographer: () =>
    hood('#806035','#ffe29a')+line('M13 48L32 9 51 48M11 33H53','#f1cd83',3)+
    dot(32,13,6,'#e1a336')+dot(32,13,3,white)+gem(32,36,6,white),
  orphan_process: () =>
    path('M15 47V26H20V17H26V12H41V19H48V33H53V48H43V43H37V52H25V45H20V47Z','#a34083','#ff85c4')+
    eyes('#a6ecff',28,6)+path('M8 15H14V21H8ZM47 7H52V12H47ZM54 26H61V33H54Z','#6ccdd8')+
    line('M20 36H44','#83ffff'),
  bit_weevil: () =>
    legs('#d664a6')+path('M16 24L32 12 48 24V42L32 53 16 42Z','#6a3273','#ed82bf')+
    eyes(white,25)+path('M28 28H36V44H40V49H28Z','#70e5fa')+
    line('M18 34H23M42 39H47','#da92ec',3),
  boss_null_crown: () =>
    dot(32,32,25,'#42274e')+dot(32,32,22,dark)+
    path('M8 17L24 27 32 8 40 27 56 17 48 44H16Z','#793570','#ff79b1',3)+
    path('M17 47H47V51H17Z','#ffe294')+gem(32,32,10,dark,'#90f0f1')+
    line('M8 35H19M42 28H57M38 44H53','#83ffff',3),
};

export function tacticalMonsterArt(mobId) {
  if (!Object.hasOwn(art, mobId)) return '';
  return `<svg viewBox="0 0 64 64" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="64" height="64" fill="#161725"/><circle cx="32" cy="32" r="26" fill="#222237"/>${art[mobId]()}</svg>`;
}
