import { exchangeShards, investTown, investmentQuote } from '../../engine/town.js';
const priceLabel = quote => quote.cost.gold + 'G · ◆' + quote.cost.shards;

export function openInvestment(modal, state, data, onSuccess) {
  const balance = () => state.gold + 'G · ◆' + state.shards;

  function showFacilities() {
    const choices = Object.keys(data.stage9Pack.townUpgrades.facilities).map(facilityId => {
      const quote = investmentQuote(state, data, facilityId);
      const status =
        {
          max: '✓ 완료',
          floor: quote.row?.unlockFloor + ' 해금 필요',
          funds: '재화 부족',
        }[quote.reason] || '투자 가능';
      return {
        label:
          quote.facility.name +
          '\n' +
          (quote.row ? '다음 Lv.' + quote.row.lv + ' · ' + priceLabel(quote.row) : '모든 혜택 적용 중') +
          `
Lv.` +
          quote.lv +
          ` / 5
` +
          status,
        cls: 'pack-choice',
        tone: 'invest-choice' + (quote.ok || !quote.row ? '' : ' is-short'),
        onSelect: () => showLevels(facilityId),
      };
    });
    modal.open(
      '도시 투자 · ' + balance(),
      '각 시설을 누르면 단계별 혜택과 비용을 볼 수 있어. 한 번 투자하면 혜택이 영구히 유지돼.',
      [
        ...choices,
        {
          label: '파편 교환 · 2G → ◆1',
          tone: 'exchange-entry',
          onSelect: showExchange,
        },
        {
          label: '닫기',
          tone: 'modal-nav',
        },
      ]
    );
  }

  function showExchange() {
    modal.open(
      '파편 교환 · ' + balance(),
      '남는 골드를 파편으로 바꿔. 교환한 파편은 골드로 되돌릴 수 없어.',
      [
        ...[10, 50, 250, 1000].map(shards => ({
          label: shards * 2 + 'G → ◆' + shards,
          tone: 'choice-half',
          disabled: state.gold < 2 * shards,
          onSelect: () => {
            if (exchangeShards(state, shards)) {
              onSuccess({
                mood: 'happy',
                text: '파편 ' + shards + '개를 받았어!',
              });
            }
            showExchange();
          },
        })),
        {
          label: '← 시설 목록',
          tone: 'modal-nav',
          onSelect: showFacilities,
        },
        {
          label: '닫기',
          tone: 'modal-nav',
        },
      ]
    );
  }

  function showLevels(facilityId) {
    const quote = investmentQuote(state, data, facilityId);
    const levels = quote.facility.levels.map(level => ({
      state: level.lv <= quote.lv ? 'is-done' : level === quote.row ? 'is-next' : 'is-later',
      head: (level.lv <= quote.lv ? '✓ ' : level === quote.row ? '▶ ' : '') + 'Lv.' + level.lv,
      price: level.lv <= quote.lv ? '적용 중' : level.unlockFloor + ' · ' + priceLabel(level),
      text: level.summary,
    }));
    const reason = {
      max: '최고 단계',
      floor: quote.row?.unlockFloor + ' 해금 필요',
      funds: '재화 부족',
    }[quote.reason];
    modal.open(
      quote.facility.name + ' Lv.' + quote.lv + ' · ' + balance(),
      {
        levels,
      },
      [
        {
          label: reason || 'Lv.' + quote.row?.lv + ' 영구 투자 · ' + (quote.row && priceLabel(quote.row)),
          disabled: !quote.ok,
          cls: 'btn-gold',
          onSelect: () => {
            const result = investTown(state, data, facilityId, quote.lv);
            if (result.ok) {
              onSuccess(result.gem);
            }
            showLevels(facilityId);
          },
        },
        {
          label: '← 시설 목록',
          tone: 'modal-nav',
          onSelect: showFacilities,
        },
        {
          label: '닫기',
          tone: 'modal-nav',
        },
      ]
    );
  }
  showFacilities();
}
