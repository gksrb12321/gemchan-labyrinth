import { toggleGearLock } from '../../engine/appraiser.js';
import { pickDialogue } from '../../engine/dataLoader.js';
import {
  craftCore,
  equip,
  ownerOf,
  transfer,
  useFieldManaPotion,
  useFieldPotion,
} from '../../engine/stage10.js';
import { clampVitals } from '../../engine/stats.js';
import {
  clearFracture,
  craftTargetedRelic,
  enhanceGear,
  equipGear,
  expandGearSlot,
  purifyEngraving,
  socketEngraving,
  unsocketEngraving,
} from '../../engine/workshop.js';
import { heroName, selectedHero } from '../api/heroes.js';
import { gearReward } from '../api/rewards.js';
import { showRewards } from '../components/rewards.js';
import { equippedSlot } from '../components/slots.js';
import { openEngravingFusion, openGearFusion } from '../screens/fusion.js';
import { forgeAction, setPicker } from '../screens/sets.js';

export function equipmentActions(app, { finish, updateSelection, toggle, resetInspection }) {
  const { data, modal, say, stabilizerChoices } = app;

  const gearActions = {
    'equip-gear': ({ gearUid }) => {
      const { state } = app;
      const fromBag = state.view === 'inventory';
      const result = equipGear(
        state,
        data,
        gearUid,
        fromBag ? state.selectedEquippedSlot : null,
        selectedHero(state)
      );
      if (result.ok && fromBag) {
        Object.assign(state, {
          selectedInvItem: null,
          selectedEquippedSlot: equippedSlot(state, gearUid),
        });
      }
      state.inspectTab = 'summary';
      finish(result, `${heroName(selectedHero(state))} 장비를 바꿨어.`);
    },
    'transfer-gear': ({ gearUid, eqSlot }) => {
      const { state } = app;
      const heroId = selectedHero(state);
      const result = transfer(
        state,
        data,
        ownerOf(state, gearUid),
        {
          hero: heroId,
          slot: eqSlot,
        },
        gearUid,
        state.revision
      );
      if (result.ok) {
        Object.assign(state, {
          selectedInvItem: null,
          selectedEquippedSlot: eqSlot,
        });
      }
      finish(result, `${heroName(heroId)}에게 넘겼어. 끼고 있던 장비는 서로 맞바꿨어.`);
    },
    'unequip-gear': ({ eqSlot }) => {
      Object.assign(app.state, {
        inspectTab: 'summary',
        selectedInvItem: null,
        selectedEquippedSlot: eqSlot,
      });
      finish(equip(app.state, data, selectedHero(app.state), eqSlot, null), '장비를 벗었어.');
    },
    'toggle-gear-lock': ({ gearUid }) => {
      const { state } = app;
      const result = toggleGearLock(state, gearUid);
      const filteredByLock = ['locked', 'unlocked'].includes(state.inventoryLists?.gear?.filter);
      if (result.ok && filteredByLock && state.selectedInvItem === `gear:${gearUid}`) {
        Object.assign(state, resetInspection);
      }
      finish(
        result,
        result.locked
          ? '잠가 뒀어! 이제 실수로 갈아 버릴 일은 없겠지~'
          : '잠금 해제! 분해소에 들고 가도 난 모른다?'
      );
    },
    'use-field-potion': ({ hero }) => finish(useFieldPotion(app.state, data, hero)),
    'use-field-mana': ({ hero, manaKind }) => finish(useFieldManaPotion(app.state, data, manaKind, hero)),
    'select-workshop-gear': ({ gearUid, jump }) => {
      updateSelection({
        selectedWorkshopGearUid: gearUid,
        selectedWorkshopEngUid: null,
      });
      if (jump) {
        document.getElementById('work-card')?.scrollIntoView({
          block: 'start',
        });
      }
    },
    'select-workshop-eng': ({ engUid }) =>
      updateSelection({
        selectedWorkshopEngUid: toggle('selectedWorkshopEngUid', engUid),
      }),
    'workshop-slot-filter': ({ slot }) =>
      updateSelection({
        workshopSlotFilter: slot || 'all',
      }),
    'select-craft-slot': ({ slot }) =>
      updateSelection({
        craftSlot: slot,
      }),
    'select-craft-floor': ({ floor }) =>
      updateSelection({
        craftFloorId: floor,
      }),
    'expand-slot': ({ gearUid }) => finish(expandGearSlot(app.state, data, gearUid)),
    'enhance-gear': ({ gearUid, expectedLevel }) => {
      const { state } = app;
      const result = enhanceGear(state, data, gearUid, {
        expectedLevel: Number(expectedLevel),
        useStabilizer: !!stabilizerChoices[gearUid],
      });
      if (result.ok && result.usedStabilizer && (state.stabilizers || 0) < 1) {
        delete stabilizerChoices[gearUid];
      }
      clampVitals(state, data);
      if (result.ok && result.outcome !== 'success') {
        finish({
          gem: {
            text: `${result.gem.text} ${pickDialogue(data, 'enhance_fail')}`,
          },
        });
      } else {
        finish(result);
      }
    },
    'clear-fracture': ({ gearUid }) => {
      const result = clearFracture(app.state, data, gearUid);
      clampVitals(app.state, data);
      finish(result);
    },
    'socket-eng': ({ gearUid, engUid }) => {
      const result = socketEngraving(app.state, data, gearUid, engUid);
      if (result.ok) {
        app.state.selectedWorkshopEngUid = null;
      }
      finish(result);
    },
    'unsocket-eng': ({ gearUid, engUid }) => {
      const result = unsocketEngraving(app.state, data, gearUid, engUid);
      app.state.selectedWorkshopEngUid = null;
      finish(result ?? {}, '각인을 떼어 보관함에 넣었어.');
    },
    'purify-eng': ({ engUid }) => finish(purifyEngraving(app.state, data, engUid)),
    'open-fusion': () =>
      openGearFusion(
        modal,
        app.state,
        data,
        (result, quote) => {
          if (result.ok) {
            delete stabilizerChoices[quote.used];
            say(
              'gemchan',
              `가공 완료! ${quote.description}${result.returned ? ` · 각인 ${result.returned}개 반환` : ''}`
            );
          } else {
            say('gemchan', '재료나 비용이 달라졌어. 다시 확인해 줘!');
          }
          app.commit();
        },
        () => {
          app.setSubView('workshop', 'craft');
          app.commit();
        }
      ),
    'craft-targeted-relic': ({ slot, floor }) => {
      const result = craftTargetedRelic(app.state, data, slot, floor);
      if (!result.ok) {
        finish({
          gem: result.gem || {
            text: '재료가 모자라잖아! 분해금속과 파편, 골드부터 챙겨 와~',
          },
        });
        return;
      }
      app.state.craftFloorId = floor;
      const message = '짜잔~ 부위는 확실하게 맞춰 줬어! 뭐가 나올지는 감정소에서 확인해♡';
      finish({
        gem: {
          text: message,
        },
      });
      showRewards({
        title: '유물 연성 성공!',
        items: [
          {
            type: 'relic',
            name: result.relic.label,
            rarity: result.relic.rolledRarity,
            amount: 1,
          },
        ],
        gemLine: message,
      });
    },
    'set-list': () => setPicker(app, data),
    'set-part': ({ slot }) =>
      updateSelection({
        selectedSetSlot: slot,
      }),
    'set-prefix': ({ prefix }) =>
      updateSelection({
        selectedSetPrefix: prefix,
      }),
    'set-prize': ({ rev }) => forgeAction(app, data, finish, 'claim', rev),
    'set-make': ({ rev }) => forgeAction(app, data, finish, 'make', rev),
    'craft-core': ({ core }) => {
      const result = craftCore(app.state, data, core);
      finish(result, '코어 완성! 심장이 뛰는 소리 들려? 바로 끼워 보자♡');
      if (result.ok) {
        showRewards({
          title: '코어 제작 완료',
          items: [
            gearReward(
              {
                id: core,
              },
              data
            ),
          ],
        });
      }
    },
  };
  for (const action of ['promote-eng', 'fuse-forbidden', 'lock-eng', 'synthesize-mut']) {
    gearActions[action] = dataset =>
      openEngravingFusion(modal, app.state, data, action, dataset, result => finish(result));
  }

  return gearActions;
}
