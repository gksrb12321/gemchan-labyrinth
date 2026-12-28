import {
  RARITY_ORDER,
  appraiseBatch,
  appraiseRelic,
  dismantleBatch,
  dismantleGear,
  getAppraisalCost,
  identifyRelic,
} from '../../engine/appraiser.js';
import { claimAllCodexRewards, claimCodexReward } from '../../engine/codex.js';
import { pickDialogue } from '../../engine/dataLoader.js';
import { inPreset } from '../../engine/party.js';
import { claimSurvey, ownerOf } from '../../engine/stage10.js';
import { clampVitals } from '../../engine/stats.js';
import {
  appraisalRewards,
  codexRewards,
  engravingReward,
  gearReward,
  rewardSnapshot,
} from '../api/rewards.js';
import { showRewards } from '../components/rewards.js';

export function appraisalActions(app, { finish }) {
  const { data, modal, stabilizerChoices } = app;

  function appraiseOne(relicUid, choiceIndex) {
    const { state } = app;
    const result = appraiseRelic(state, data, relicUid, Math.random, choiceIndex);
    if (!result.ok) {
      finish(result);
      return;
    }
    const item =
      result.itemKind === 'gear'
        ? gearReward(
            {
              id: result.itemId,
            },
            data
          )
        : engravingReward(result.itemId, data);
    if (result.gearInfo) {
      item.desc = [result.gearInfo, item.desc].filter(Boolean).join(' · ');
    }
    const message =
      result.rewardType === 'relic_box' ||
      (result.itemKind === 'gear' && RARITY_ORDER.indexOf(item.rarity) >= RARITY_ORDER.indexOf('희귀'))
        ? pickDialogue(data, 'loot_rare', {
            fallback: result.gem?.text,
          })
        : result.gem?.text;
    finish({
      gem: {
        text: message,
      },
    });
    showRewards({
      source: 'appraisal',
      gemLine: message,
      items: [
        item,
        ...(result.shardsBonus > 0
          ? [
              {
                type: 'shards',
                amount: result.shardsBonus,
              },
            ]
          : []),
        ...(result.gotCatalyst
          ? [
              {
                type: 'catalysts',
                amount: 1,
              },
            ]
          : []),
      ],
    });
  }

  function showSalvage(title, result, count) {
    showRewards({
      source: 'event',
      mode: 'toast',
      title,
      items: [
        {
          type: 'gold',
          amount: result.gold ?? result.totalGold,
        },
        {
          type: 'shards',
          amount: result.shards ?? result.totalShards,
        },
        {
          type: 'item',
          name: '강화석 · 분해금속 각',
          amount: count,
        },
        ...((result.affixDust ?? result.totalDust)
          ? [
              {
                type: 'item',
                name: '수식어 가루',
                amount: result.affixDust ?? result.totalDust,
              },
            ]
          : []),
      ],
    });
  }
  const appraisal = {
    'appraise-relic': ({ relicUid }) => {
      const relic = app.state.unidentifiedRelics.find(item => item.uid === relicUid);
      const candidates = identifyRelic(app.state, data, relic);
      if (!candidates?.dual) {
        appraiseOne(relicUid);
        return;
      }
      modal.open(
        `선택 감정 · ${relic.rolledRarity}`,
        `같은 부위의 후보 중 하나를 선택해. 취소해도 후보는 그대로야. 감정료 ${getAppraisalCost(relic, app.state)}G`,
        [
          ...candidates.rows.map((row, index) => ({
            label: `${data.gearsById[row.itemId].name} · ${row.info}`,
            onSelect: () => appraiseOne(relicUid, index),
          })),
          {
            label: '나중에 선택',
          },
        ]
      );
    },
    'appraise-batch': () => {
      const before = rewardSnapshot(app.state);
      const result = appraiseBatch(app.state, data);
      if (!result.ok || !result.count) {
        finish(result);
        return;
      }
      const items = appraisalRewards(result.results, data).sort(
        (first, second) => RARITY_ORDER.indexOf(second.rarity) - RARITY_ORDER.indexOf(first.rarity)
      );
      for (const resource of ['shards', 'catalysts']) {
        items.push({
          type: resource,
          amount: app.state[resource] - before.counts[resource],
        });
      }
      const message = `${result.count}개 한 번에 감정 완료! 총 ${result.totalGoldSpent}G 썼어~`;
      finish({
        gem: {
          text: message,
        },
      });
      showRewards({
        source: 'appraisal',
        title: `일괄 감정 완료 (${result.count}개)`,
        items,
        gemLine: message,
      });
    },
    'dismantle-batch': ({ maxRarity }) => {
      const result = dismantleBatch(app.state, data, {
        maxRarity,
      });
      if (!result.ok || !result.count) {
        finish(result);
        return;
      }
      for (const uid of result.dismantledUids) {
        delete stabilizerChoices[uid];
      }
      finish({
        gem: {
          text: `잡템 ${result.count}개 싹 갈아 버렸어~${result.returnedEngravings ? ` 각인 ${result.returnedEngravings}개는 보관함에 돌려놨어.` : ''}`,
        },
      });
      showSalvage(`일괄 분해 완료 (${result.count}개)`, result, result.count);
    },
    'dismantle-gear': ({ gearUid }) => {
      const { state } = app;
      const dismantle = () => {
        const result = dismantleGear(state, data, gearUid);
        if (result.ok) {
          delete stabilizerChoices[gearUid];
        }
        clampVitals(state, data);
        finish(result);
        if (result.ok) {
          showSalvage('장비 분해 완료', result, 1);
        }
      };
      const item = state.inventoryGear.find(piece => piece.uid === gearUid);
      const gear = data.gearsById[item?.id];
      const warnings = item
        ? [
            inPreset(state, gearUid) && '프리셋에 사용 중',
            (item.inscription || item.affixes) && '수식어 가공',
            item.quality === 120 && '품질 120',
            item.enhance > 0 && `+${item.enhance} 조율`,
            gear?.rarity === '신화' && '신화 등급',
          ].filter(Boolean)
        : [];
      if (!warnings.length || ownerOf(state, gearUid)) {
        dismantle();
        return;
      }
      modal.open(
        '귀중한 장비 분해 확인',
        `[${gear?.name || item.id}] (${warnings.join(' · ')})을(를) 정말 분해할까?
조율 비용은 환급되지 않고 장착 각인만 보관함으로 반환돼.`,
        [
          {
            label: '분해한다',
            cls: 'btn-danger',
            onSelect: dismantle,
          },
          {
            label: '취소',
          },
        ]
      );
    },
    'claim-survey': ({ floor }) => {
      if (claimSurvey(app.state, floor)) {
        finish({
          gem: {
            text: `${floor}를 한 번에 전부 탐사했어! 심연의 촉매 하나를 받았어♡`,
          },
        });
        showRewards({
          source: 'codex',
          title: `${floor} 완전 탐사`,
          items: [
            {
              type: 'catalysts',
              amount: 1,
            },
          ],
        });
      }
    },
    'claim-codex-reward': ({ mobId, tierIdx }) =>
      showCodexReward(
        claimCodexReward(app.state, data, mobId, Number(tierIdx)),
        result => `도감 보상 · ${result.mobName}`
      ),
    'claim-all-codex': () =>
      showCodexReward(
        claimAllCodexRewards(app.state, data),
        result => `도감 보상 일괄 수령 (${result.count}건)`
      ),
  };

  function showCodexReward(result, titleFor) {
    finish(result);
    const items = result.ok ? codexRewards(result.rewards) : [];
    if (items.length > 0) {
      showRewards({
        source: 'codex',
        title: titleFor(result),
        items,
        gemLine: result.gem?.text,
      });
    }
  }
  return appraisal;
}
