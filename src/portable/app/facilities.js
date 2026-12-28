import { setListControl } from '../components/inventoryFilters.js';
import { appraisalActions } from './appraisalActions.js';
import { equipmentActions } from './equipmentActions.js';
import { libraryActions } from './libraryActions.js';
import { townActions } from './townActions.js';

const ACTION_ERRORS = {
  level_required: '요구 레벨이 모자라. 조금 더 키우고 와!',
  forbidden_limit: '금기 각인은 두 사람을 합쳐 2개까지야. 다른 장비부터 빼 줘.',
  already_worn: '다른 사람이 끼고 있는 장비야. 교환 버튼을 눌러 줘.',
  in_dungeon: '교환은 도시에서만 할 수 있어.',
  busy: '전투나 사건이 끝난 다음에 바꿀 수 있어.',
  invalid_skill: '이 사람이 쓸 수 없는 스킬이야.',
  invalid_loadout: '네 칸을 모두 채워야 해.',
};
const actionFailure = result =>
  result.gem?.text || ACTION_ERRORS[result.reason] || '지금은 할 수 없어. 조건을 다시 확인해 줘.';

export function facilityActions(app) {
  const { say } = app;

  function notify(result, fallback = '') {
    if (result.ok === false) {
      say('gemchan', actionFailure(result));
    } else if (result.gem) {
      say('gemchan', result.gem.text);
    } else if (fallback) {
      say('gemchan', fallback);
    }
  }

  function finish(result, message) {
    notify(result, message);
    app.commit();
    return result;
  }
  const updateSelection = patch => {
    Object.assign(app.state, patch);
    app.commit();
  };
  const toggle = (field, value) => (!value || app.state[field] === value ? null : value);
  const resetInspection = {
    inspectTab: 'summary',
    selectedInvItem: null,
    selectedEquippedSlot: null,
  };
  const navigation = {
    'open-view': ({ view }) => app.openView(view),
    'open-facility': options => app.openView('town', options),
    'town-facility': options => app.openView('town', options),
    'facility-sub': ({ sub }) => {
      app.setSubView(app.state.townFacility, sub);
      app.commit();
      app.scrollTop();
    },
    'select-hero': ({ hero }) =>
      updateSelection({
        ...resetInspection,
        selectedHero: hero,
        gearSlotFilter: 'all',
        selectedWorkshopGearUid: null,
        selectedWorkshopEngUid: null,
        selectedLibrarySkillId: null,
        librarySkillDetail: false,
      }),
    'inspect-tab': ({ inspectTab }) =>
      updateSelection({
        inspectTab,
      }),
    'close-inspect': () => updateSelection(resetInspection),
    'inspect-equipped': ({ eqSlot, slot }, button) => {
      const expanded = button.getAttribute('aria-expanded') === 'true';
      updateSelection({
        selectedInvItem: null,
        inspectTab: 'summary',
        selectedEquippedSlot: expanded ? null : eqSlot,
        gearSlotFilter: expanded ? 'all' : slot,
      });
    },
    'inspect-item': ({ inspectKey }, button) => {
      const expanded = button.getAttribute('aria-expanded') === 'true';
      updateSelection({
        inspectTab: 'summary',
        selectedInvItem: expanded ? null : inspectKey,
        ...(expanded && {
          selectedEquippedSlot: null,
        }),
      });
    },
    'inv-tab': ({ invTab }) =>
      updateSelection({
        ...resetInspection,
        inventoryTab: invTab,
      }),
    'gear-slot-filter': ({ slot }) =>
      updateSelection({
        ...resetInspection,
        gearSlotFilter: slot || 'all',
      }),
    'list-control': ({ field, value }) => {
      if (setListControl(app.state, field, value)) {
        app.commit();
      }
    },
    'inspect-stat': ({ stat }) =>
      updateSelection({
        selectedStatKey: toggle('selectedStatKey', stat),
        selectedDerivedKey: null,
      }),
    'inspect-derived': ({ derived }) =>
      updateSelection({
        selectedDerivedKey: toggle('selectedDerivedKey', derived),
        selectedStatKey: null,
      }),
    'stats-tab': ({ statsTab }) =>
      updateSelection({
        statsTab,
      }),
    'codex-tab': ({ codexTab }) =>
      updateSelection({
        codexTab: codexTab || 'floors',
      }),
  };
  const context = { finish, updateSelection, toggle, resetInspection };
  return {
    ...navigation,
    ...townActions(app, context),
    ...libraryActions(app, context),
    ...equipmentActions(app, context),
    ...appraisalActions(app, context),
  };
}
