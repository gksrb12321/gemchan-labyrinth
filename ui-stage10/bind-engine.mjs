import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Only the renderer is retained from the supplied single-file UI. Its minified
// names are locked to this input. All game code is bundled from src/engine.
const moduleHash = 'ccbf6d63d583cbfaedfa5a147b722bab3b6dd451ba8776fab3931f31c9966074';
const bindings = {
  appraiser: {
    getAppraisalDistribution:'At', RELIC_KINDS:'Go', BUCKET_TO_RARITY:'Kn',
    appraiseBatch:'Kr', appraiseRelic:'Ks', getAppraisalCost:'Rt',
    isValidRarity:'Tn', identifyRelic:'Tt', getTargetedGearWeights:'Us',
    getRelicCandidates:'Vr', dismantleBatch:'Wr', engravingCollisions:'Ws',
    RARITY_ORDER:'X', dismantleReward:'Xs', dismantleGear:'Ys',
    toggleGearLock:'fc', APPRAISAL_TABLES:'so', getAppraisalPoolForBucket:'xn',
  },
  books: {
    missingBook:'Ie', getBindingProgress:'Lt', WINS_PER_BINDING:'Mn',
    useBookmark:'Xc', bookChance:'da', canBind:'ua',
  },
  chasers: {
    chaserHold:'ho',
  },
  codex: {
    codexWeakness:'ad', getMobMilestones:'go', claimCodexReward:'ha',
    claimAllCodexRewards:'ld', isCodexMilestoneClaimed:'ma', getClaimableCodexRewards:'or',
    getCodexMasteryBonus:'tr',
  },
  combat: {
    B9F_AXIOMS:'_o', createCombatSession:'os',
  },
  dataLoader: {
    pickDialogue:'H', loadGameData:'Td',
  },
  elements: {
    skillCombo:'Gt', ELEMENT_NAMES:'Hn', skillElement:'We',
  },
  engravingCraft: {
    applyEngravingCraft:'Li', promotionStep:'ft', quoteEngravingCraft:'pr',
    usableEngravings:'qt', engravingPrice:'zt',
  },
  engravingEffects: {
    rankOf:'Ce', forbiddenCount:'Fn', recoveryRate:'Rn',
    describeEngraving:'we', isForbidden:'xe',
  },
  expeditionRisk: {
    protectRelic:'Ri', pursuer:'Xe', protectionLimit:'dt',
    backpack:'pn', materialHint:'va',
  },
  exploration: {
    getCodexExplorationSummary:'Ci', claimSurvey:'md', canClaimSurvey:'rr',
  },
  gear: {
    scaledStat:'Oo', getEnhanceLevel:'$e', DROP_LEVELS:'As', affixEffect:'Do',
    affixSlots:'Ee', activeAffixes:'Hr', canInscribe:'Pt',
    normalizeGearTraits:'Se', hasReserve:'Ts', canWear:'bn',
    getGearTraitBonuses:'jr', modifier:'qe', affixLabel:'tn',
    getGearInfo:'ue', bestAffixes:'zr',
  },
  gradedChest: {
    quoteNodeChest:'bo',
  },
  inventory: {
    INVENTORY_LISTS:'jt', normalizeInventoryLists:'pt',
  },
  library: {
    useSkillBook:'Da', learnSkill:'Ga', equipSkillToSlot:'Ha',
    getLibrarySnapshot:'yr',
  },
  nodeEvents: {
    quoteChoice:'ur', awardLabel:'awardLabel',
  },
  nodeRun: {
    move:'Bu', chooseOption:'Eu', startRun:'So',
    returnFromRun:'Su', nextNodes:'Za',
  },
  party: {
    partyLevel:'An', equipSkill:'Cc', transfer:'Ec',
    craftCore:'Ic', inPreset:'It', ownerOf:'Pe',
    equip:'Yo', HEROES:'Z', changed:'_e',
    member:'ee', uiField:'lo', memberView:'ne',
  },
  partyCombat: {
    cancelConfirmation:'Mu', targetsOf:'Sn', ITEMS:'Xt',
    nextOrder:'Ya', commandFor:'ot', quoteAction:'rt',
    createPartyBattle:'ss', preview:'wr', applyAction:'wu',
    incoming:'yt', scaleEnemy:'Va',
  },
  save: {
    gameSnapshot:'jn', createSaveManager:'zd',
  },
  simulator: {
    balanceSimulationSteps:'Fu',
  },
  skillMastery: {
    getSkillMastery:'$n', trainSkill:'Js', resolveSkill:'On',
    selectSkillBranch:'Qs', getSkillTrainingQuote:'qo',
  },
  state: {
    healingMultiplier:'Be', EQUIP_SLOT_ORDER:'De', getAllEquippedGear:'Dt',
    hasGear:'G', isFloorUnlocked:'J', validateContracts:'Ln',
    isCommonEngraving:'Oe', isActiveCurse:'Ve', isCursePenaltyActive:'Vn',
    createLegacyState:'Wn', getSealedCurseTarget:'aa', getProficiencyLevel:'cn',
    proficiencyPrice:'jo', validId:'me', getAllEquippedEngravings:'pe',
    getFloorUnlockRequirementText:'po', createInitialState:'sa', FLOOR_IDS:'z',
  },
  stats: {
    getStatInspectionData:'Bc', getEffectiveStats:'C', getEnhanceBonus:'Ot',
    describeSkillStatScaling:'Vo', CRIT_CAP:'ei', getDetailedStatsBreakdown:'ni',
    DODGE_CAP:'oa', clampVitals:'se',
  },
  tactics: {
    RESPONSE_NAMES:'er',
  },
  town: {
    workshopPrice:'Ge', investTown:'Hc', townEffects:'L',
    alchemyXp:'Qo', presetCount:'Xn', investmentQuote:'pi',
    exchangeShards:'qc', TOWN_RESOURCES:'ui',
  },
  waves: {
    waveHold:'Ut', waveStatus:'hr',
  },
  workshop: {
    ENHANCE_TABLE:'Ba', useFieldManaPotion:'Ca', useFieldPotion:'Ea',
    getEnhanceQuote:'Fa', enhanceGear:'Jd', equipGear:'Kd',
    restInTown:'Nd', buyShopItem:'Pa', expandGearSlot:'Qd',
    innMenu:'Qe', getRestCost:'Sa', buyInnBlessing:'Ud',
    socketEngraving:'Wd', unsocketEngraving:'Xd', purifyEngraving:'Yd',
    clearFracture:'Zd', synthesizeMutation:'eu', applyPreset:'ou',
    craftTargetedRelic:'ru', savePreset:'tu', CRAFT_COST:'zn',
  },
};

export async function bindEngine(js) {
  const hash = createHash('sha256').update(js.replaceAll('\r\n', '\n')).digest('hex');
  const start=js.indexOf('var Br=[["첫 출정",');
  if (hash!==moduleHash || start<0) throw Error('Review engine bindings for the new base UI');
  const entry=`export {gearStats,gearCombatPreview,activeSets,revisitBonusPct,materialName,jobStatus,jobAction,quoteSetGear,craftSetGear,setCollection,claimCollection,forgePrefixes} from './stage10.js';\n`+
    Object.entries(bindings).map(([mod,names])=>
    `export { ${Object.keys(names).join(',')} } from './${mod}.js';`).join('\n');
  const built=await build({
    stdin:{contents:entry,resolveDir:fileURLToPath(new URL('../src/engine/',import.meta.url))},
    bundle:true,write:false,platform:'browser',target:'es2022',format:'iife',globalName:'S11',
    external:['node:*'],define:{'import.meta.url':'"file:///"'},minify:true,charset:'utf8'
  });
  const names=Object.values(bindings).flatMap(group=>Object.entries(group))
    .filter(([name])=>!['preview','awardLabel'].includes(name)).map(pair=>pair.join(':'));
  return {view:js.slice(start),module:`${built.outputFiles[0].text}
const {${names.join(',')}}=S11;
const wr=(s,d,cmd)=>S11.preview(s,d,cmd,{details:true});
`};
}
