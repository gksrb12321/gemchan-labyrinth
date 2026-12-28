import { pickDialogue } from '../../engine/dataLoader.js';
import { restInTown, startRun } from '../../engine/stage10.js';
import { applyPreset, buyInnBlessing, buyShopItem, savePreset } from '../../engine/workshop.js';
import { shortName } from '../components/rarity.js';
import { openInvestment } from '../screens/investment.js';

export function townActions(app, { finish, updateSelection, toggle }) {
  const { data, modal, say } = app;

  const town = {
    'rest-town': () => finish(restInTown(app.state, data)),
    'buy-blessing': ({ blessingId }) => finish(buyInnBlessing(app.state, blessingId)),
    'buy-shop': ({ shopId }) => finish(buyShopItem(app.state, data, shopId)),
    'town-invest': () =>
      openInvestment(modal, app.state, data, dialogue => {
        say('gemchan', dialogue.text);
        app.commit();
      }),
    'select-sortie-floor': ({ floor }) =>
      updateSelection({
        sortieFloorId: toggle('sortieFloorId', floor),
        sortieContracts: [],
      }),
    'toggle-risk-contract': ({ contract }) => {
      const selected = app.state.sortieContracts || [];
      updateSelection({
        sortieContracts: selected.includes(contract)
          ? selected.filter(id => id !== contract)
          : [...selected, contract].slice(0, 2),
      });
    },
    'confirm-sortie': ({ floor }) => {
      if (
        startRun(app.state, data, floor, {
          contracts: app.state.sortieContracts || [],
        }).ok
      ) {
        app.enterRun();
        say('gemchan', pickDialogue(data, `explore_enter_${floor}`) || pickDialogue(data, 'explore_enter'));
      } else {
        say('gemchan', '출정 조건을 다시 확인해 줘!');
      }
      app.commit();
      app.scrollTop();
    },
    'codex-jump-floor': ({ floor }) => {
      Object.assign(app.state, {
        sortieFloorId: floor,
        sortieContracts: [],
      });
      app.openView('dungeon');
    },
    'save-preset': ({ presetIndex }) => {
      const { state } = app;
      const index = Number(presetIndex);
      const weapon = state.inventoryGear.find(item => item.uid === state.party[0].equipped.weapon);
      const name = shortName(data.gearsById[weapon?.id]?.name || '무기 없음', 8);
      const save = () =>
        finish(savePreset(state, index, name), `프리셋 ${index + 1}번에 두 사람 장비랑 스킬을 저장했어♡`);
      const existing = state.presets[index];
      if (existing) {
        modal.open(
          `프리셋 ${index + 1} 덮어쓰기`,
          `[${existing.name}] 대신 지금 두 사람의 장비와 스킬을 저장할까?`,
          [
            {
              label: '덮어쓴다',
              cls: 'btn-primary',
              onSelect: save,
            },
            {
              label: '취소',
            },
          ]
        );
      } else {
        save();
      }
    },
    'apply-preset': ({ presetIndex }) => {
      const index = Number(presetIndex);
      const result = applyPreset(app.state, data, index);
      const missing = [
        result.skippedGear?.length > 0 && `장비 ${result.skippedGear.length}개`,
        result.skippedSkills?.length > 0 && `스킬 ${result.skippedSkills.length}개`,
      ]
        .filter(Boolean)
        .join(', ');
      finish(
        result,
        missing
          ? `프리셋 ${index + 1}번으로 갈아입었는데, ${missing}는 이제 없어서 못 꼈어!`
          : `프리셋 ${index + 1}번 장착 완료! 이 천재는 옷 갈아입는 것도 빠르다구~`
      );
    },
  };
  return town;
}
