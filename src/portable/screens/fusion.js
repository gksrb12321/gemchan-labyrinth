import {
  applyEngravingCraft,
  engravingPrice,
  promotionStep,
  quoteEngravingCraft,
  usableEngravings,
} from '../../engine/engravingCraft.js';
import { describeEngraving, forbiddenCount, isForbidden, rankOf } from '../../engine/engravingEffects.js';
import {
  applyBench,
  applyFusion,
  benchQuotes,
  fusionQuotes,
  promotionModifiers,
  protectedMaterial,
  singleGearAction,
} from '../../engine/fusion.js';
import {
  affixEffect,
  affixLabel,
  affixSlots,
  getEnhanceLevel,
  getGearInfo,
  getGearTraitBonuses,
} from '../../engine/gear.js';
import { gearStats } from '../../engine/stage10.js';
import { alchemyXp, workshopPrice } from '../../engine/town.js';
import { synthesizeMutation } from '../../engine/workshop.js';
import { GEAR_STATS } from '../api/gear.js';
import { escapeHtml } from '../components/markup.js';
import { rarityClass } from '../components/rarity.js';

function engravingName(data, engraving) {
  const definition = describeEngraving(data, engraving);
  const status = definition.mutated
    ? '변이'
    : definition.tier === 'common'
      ? '기초'
      : engraving.state === 'purified'
        ? '정화'
        : engraving.state === 'overcome'
          ? '극복'
          : '저주 ' + (engraving.progress || 0) + '/' + definition.target;
  return definition.name + ' · ' + status + ' · #' + engraving.uid;
}

function fusionTools(modal, state) {
  const units = {
    gold: 'G',
    shards: '파편',
    metal: '분해금속',
    catalysts: '촉매',
    dust: '가루',
  };
  const price = (cost, missing = false) =>
    Object.entries(units)
      .flatMap(([key, label]) => {
        const amount = (cost[key] || 0) - (missing ? state[key === 'dust' ? 'affixDust' : key] || 0 : 0);
        return amount > 0 ? [key === 'gold' ? amount + 'G' : label + ' ' + amount] : [];
      })
      .join(' · ');
  const payment = cost =>
    price(cost, true) ? '부족 ' + price(cost, true) : price(cost) || '추가 비용 없음';
  const row = (label, value, tone = '') =>
    value
      ? `<div class="fxn-row ${tone}"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`
      : '';
  const note = (text, tone = '') => (text ? `<div class="fxn-note ${tone}">${escapeHtml(text)}</div>` : '');
  const bill = cost => row('비용', price(cost) || '재화 소모 없음') + row('부족', price(cost, true), 'loss');
  const pick = (title, detail, apply, disabled = false, tone = '') => ({
    label: [title, detail].filter(Boolean).join('\n'),
    cls: 'pack-choice',
    tone: 'fxn-choice ' + tone,
    disabled,
    onSelect: apply,
  });
  const confirm = (label, apply, disabled = false) => ({
    label: disabled ? '재료 또는 비용 부족' : label,
    cls: 'btn-gold',
    tone: 'fxn-confirm',
    disabled,
    onSelect: apply,
  });
  const sheet = (title, body, buttons, back) =>
    modal.open(
      title,
      {
        html: `<div class="fxn-sheet">${body}</div>`,
      },
      [
        ...buttons,
        ...(back
          ? [
              {
                label: '이전 단계',
                onSelect: back,
                tone: 'modal-nav',
              },
            ]
          : []),
      ],
      {
        closable: true,
      }
    );
  return {
    price,
    payment,
    row,
    note,
    bill,
    pick,
    confirm,
    sheet,
  };
}

function fusionGears(state, data) {
  return state.inventoryGear.filter(
    item => data.gearsById[item.id] && !data.gearsById[item.id].partyOnly && !protectedMaterial(state, item)
  );
}

function fusionBook(state, data) {
  const pieces = usableEngravings(state).sort((left, right) => rankOf(left) - rankOf(right));
  const matching = id => pieces.filter(piece => piece.id === id);

  function promote(base) {
    const step = promotionStep(data, base);
    if (!step) {
      return null;
    }
    const pool = matching(base.id).filter(piece => piece !== base);
    const req = step.materialRequirement;
    const ready = [req, req.altMaterial].some(
      rule => rule && pool.filter(piece => rankOf(piece) >= rule.minRank).length >= rule.count
    );
    return {
      base,
      step,
      pool,
      ready,
      cost: engravingPrice(state, step.cost),
    };
  }
  const promotions = pieces.map(promote).filter(Boolean);
  const list = forbidden =>
    (forbidden ? data.forbiddenFusions.recipes : data.mutationRecipes).map((recipe, index) => {
      const ids = forbidden ? recipe.ingredients : [recipe.a, recipe.b];
      const result = data.engravingsById[forbidden ? recipe.id : recipe.result];
      const missing = ids.filter(id => !matching(id).length);
      const cost = forbidden
        ? engravingPrice(state, recipe.cost)
        : workshopPrice(state, recipe.cost?.gold || 0, recipe.cost?.shards || 0, 'mutation');
      return {
        recipe,
        index,
        ids,
        result,
        missing,
        cost,
        forbidden,
      };
    });
  return {
    matching,
    promotions,
    list,
  };
}

function engravingFlow(modal, state, data, action, dataset, finish) {
  const { price, payment, row, note, bill, pick, confirm, sheet } = fusionTools(modal, state);
  const { matching, promotions, list } = fusionBook(state, data);
  const describe = piece => {
    const db = describeEngraving(data, piece);
    return db.tier === 'common' || db.mutated ? db.name + ' · #' + piece.uid : engravingName(data, piece);
  };
  const effect = piece => describeEngraving(data, piece).optDesc;
  const unavailable = '장착·잠금·프리셋에 든 각인은 제외돼요.';
  const forbiddenRisk = '장착 시 저주 2개 · 파티 최대 2개 장착\n정화·극복·승급·봉인 불가';
  const sortReady = (left, right) => Number(right.ready) - Number(left.ready);
  const xp = amount => row('연금 숙련', '+' + amount);

  function promoteList() {
    const options = promotions.sort(sortReady).map(promotion => {
      const { base, step, cost, ready } = promotion;
      const need =
        step.toRank === 2 ? '같은 각인 I 이상 1개 필요' : '같은 각인 II 이상 1개 또는 I 이상 2개 필요';
      return pick(
        describe(base),
        ready ? step.label + ' · ' + payment(cost) : need,
        () => material(promotion),
        !ready
      );
    });
    sheet(
      '1 / 2　남길 각인',
      note('본체의 단계만 올려요. 정화 상태와 극복 진행도는 유지돼요.', 'focus') +
        note('I → II　같은 각인 I 이상 1개 소모\nII → III　같은 각인 II 이상 1개 또는 I 이상 2개 소모') +
        note(unavailable) +
        note(!options.length && '승급할 수 있는 각인이 없어요.', 'loss'),
      options
    );
  }

  function material(promotion, first = null) {
    const { base, step, pool, cost } = promotion;
    const target = {
      ...base,
      rank: step.toRank,
    };
    const detail = first
      ? '두 번째 재료를 골라 주세요.'
      : step.toRank === 3
        ? 'II 이상 1개 또는 I 이상 2개를 골라 주세요.'
        : 'I 이상 1개를 골라 주세요.';
    const choices = pool
      .filter(piece => piece !== first)
      .map(piece => {
        const needSecond = !first && rankOf(piece) < step.materialRequirement.minRank;
        return pick(
          describe(piece),
          needSecond ? '같은 각인 1개 추가 필요' : effect(piece),
          () => {
            if (needSecond) {
              return material(promotion, piece);
            }
            const parts = [base, first, piece].filter(Boolean);
            const quote = quoteEngravingCraft(state, data, {
              type: 'promote',
              uids: parts.map(ingredient => ingredient.uid),
            });
            if (!quote.ok) {
              return finish(quote);
            }
            const db = describeEngraving(data, target);
            const risk = base.state === 'active' && db.curseDesc;
            sheet(
              '각인 승급 확인',
              row('결과', db.name, 'gain') +
                row('현재', effect(base)) +
                row('승급 후', effect(target), 'gain') +
                note(
                  base.state === 'purified'
                    ? '정화 유지 · 위 수치 효과의 50% 적용'
                    : risk
                      ? '저주 유지 · ' +
                        risk +
                        '\n' +
                        db.overcomeDesc +
                        ' (' +
                        (base.progress || 0) +
                        '/' +
                        db.target +
                        ')'
                      : '본체 상태와 진행도 유지'
                ) +
                row('본체', describe(base)) +
                parts
                  .slice(1)
                  .map(ingredient => row('소모', describe(ingredient), 'loss'))
                  .join('') +
                xp(quote.xp) +
                bill(quote.cost),
              [
                confirm(
                  '재료 ' + (parts.length - 1) + '개 소모 · 승급 확정',
                  () => finish(applyEngravingCraft(state, data, quote)),
                  !quote.canPay
                ),
              ],
              () => material(promotion, first)
            );
          },
          needSecond && pool.length < 2
        );
      });
    sheet(
      '2 / 2　소모할 각인',
      row('본체', describe(base)) +
        row('승급 후', effect(target), 'gain') +
        bill(cost) +
        row('첫 재료', first && describe(first), 'loss') +
        note(detail) +
        note(!promotion.ready && '보관함에 사용 가능한 재료가 부족해요.', 'loss'),
      choices,
      first ? () => material(promotion) : promoteList
    );
  }
  const forbidden = action === 'fuse-forbidden';
  const recipes = list(forbidden);
  const ingredientName = id => data.engravingsById[id].name;

  function recipeList() {
    const options = recipes
      .slice()
      .sort((left, right) => left.missing.length - right.missing.length)
      .map(entry => {
        const { ids, result, missing, cost } = entry;
        const items = ids
          .map(id => (missing.includes(id) ? '필요 ' : '보유 ') + ingredientName(id))
          .join(' + ');
        return pick(
          result.name,
          items + '\n' + (missing.length ? '재료 ' + (2 - missing.length) + '/2' : payment(cost)),
          () => select(entry),
          false,
          missing.length ? 'is-short' : ''
        );
      });
    sheet(
      forbidden ? '금기 융합' : '변이 합성',
      note('서로 다른 각인 2개를 소모해요. 승급 단계는 옮겨지지 않아요.') +
        (forbidden
          ? note(forbiddenRisk + ' · 현재 ' + forbiddenCount(state) + '개', 'loss')
          : note('결과는 변이 각인 I로 보관함에 들어가요.')) +
        note(unavailable),
      options
    );
  }

  function select(entry, chosen = []) {
    const { ids, result, missing, cost } = entry;
    const header =
      row(
        '결과',
        forbidden
          ? result.name
          : describeEngraving(data, {
              id: result.id,
              rank: 1,
            }).name,
        'gain'
      ) +
      note(result.optDesc, 'focus') +
      (forbidden ? row('저주', result.curseDesc, 'loss') + note(forbiddenRisk, 'loss') : '');
    if (missing.length) {
      return sheet(
        '재료 확인',
        header +
          row('필요', missing.map(ingredientName).join(' + '), 'loss') +
          note(unavailable) +
          bill(cost),
        [],
        recipeList
      );
    }
    // When only one copy exists its name, rank, state and UID remain visible
    // in the confirmation. Never silently choose between different copies.
    const selected = chosen.slice();
    while (selected.length < ids.length && matching(ids[selected.length]).length === 1)
      selected.push(matching(ids[selected.length])[0]);
    const back = chosen.length ? () => select(entry, chosen.slice(0, -1)) : recipeList;
    const consumed = selected.map(piece => row('소모', describe(piece), 'loss')).join('');
    if (selected.length < ids.length) {
      const next = ids[selected.length];
      return sheet(
        '소모할 ' + ingredientName(next),
        header + consumed + note('승급 단계와 진행도는 사라져요.'),
        matching(next).map(piece =>
          pick(describe(piece), effect(piece), () => select(entry, [...selected, piece]))
        ),
        back
      );
    }
    const uids = selected.map(ingredient => ingredient.uid);
    const quote = forbidden
      ? quoteEngravingCraft(state, data, {
          type: 'forbidden',
          recipeId: entry.recipe.id,
          uids,
        })
      : null;
    if (quote && !quote.ok) {
      return finish(quote);
    }
    const title = forbidden ? '금기 융합' : '변이 합성';
    sheet(
      title + ' 확인',
      header +
        consumed +
        note('두 재료의 승급 단계와 진행도는 사라져요.') +
        xp(quote?.xp ?? alchemyXp(state, 10)) +
        bill(cost),
      [
        confirm(
          '각인 2개 소모 · ' + title + ' 확정',
          () =>
            finish(
              forbidden
                ? applyEngravingCraft(state, data, quote)
                : synthesizeMutation(state, data, entry.index, uids)
            ),
          quote ? !quote.canPay : !!price(cost, true)
        ),
      ],
      back
    );
  }
  if (action === 'promote-eng') {
    const current = promotions.find(promotion => promotion.base.uid === dataset.engUid);
    return current ? material(current) : promoteList();
  }
  const entry = recipes[Number(dataset.recipeIdx)];
  return entry ? select(entry) : recipeList();
}

export function openEngravingFusion(modal, state, data, action, dataset, finish) {
  if (state.inDungeon) {
    return;
  }
  if (action !== 'lock-eng') {
    return engravingFlow(modal, state, data, action, dataset, finish);
  }
  if (action === 'lock-eng') {
    const engraving = state.engravingsBag.find(item => item.uid === dataset.engUid);
    if (!engraving || isForbidden(engraving)) {
      return;
    }
    engraving.locked = !engraving.locked;
    finish({
      ok: true,
      gem: {
        mood: 'happy',
        text: engraving.locked ? '합성 재료로 쓰지 않도록 잠갔어.' : '각인 잠금을 풀었어.',
      },
    });
  }
}

export function openGearFusion(modal, state, data, finish, openRelic) {
  const { row, note, bill, payment, pick, confirm, sheet } = fusionTools(modal, state);
  const items = fusionGears(state, data);
  const db = item => data.gearsById[item.id];
  const name = item => `[${db(item).rarity}] ${db(item).name} +${getEnhanceLevel(item)}`;
  const ident = item => name(item) + '  #' + item.uid;
  const choose = (item, detail, fn, disabled = false) =>
    pick(
      ident(item),
      [getGearInfo(item, data), detail].filter(Boolean).join('\n'),
      fn,
      disabled,
      rarityClass(db(item).rarity)
    );
  const operation = quote =>
    quote.title.replace('본체 합성 · 품질', '품질').replace('재단조 · 장비 Lv.', '장비 Lv.');
  const donors = base => items.filter(other => other !== base && db(other).slot === db(base).slot);
  const guard = '착용·잠금·프리셋을 해제하고 균열을 수리해 주세요. 코어는 사용할 수 없어요.';

  function start() {
    const options = items.filter(
      item => donors(item).length || item.freeReforge || affixSlots(item, data).reserve
    );
    sheet(
      '1 / 3　남길 장비',
      note(
        options.length ? '같은 부위의 다른 장비 1개를 소모해요.' : '같은 부위의 여분 장비 2개가 필요해요.',
        'focus'
      ) + note(guard),
      [
        ...options.map(base =>
          choose(base, '같은 부위 재료 ' + donors(base).length + '개', () => materials(base))
        ),
        pick('수식어 세공대', '장비 하나로 품질을 올리거나 수식어를 추출·부여해요.', bench),
        pick('부위 지정 유물 연성', '장비 대신 재화를 사용해요.', openRelic),
      ]
    );
  }

  function materials(base) {
    const singles = [base.freeReforge && 'free', affixSlots(base, data).reserve && 'swap']
      .filter(Boolean)
      .map(op => {
        const preview = singleGearAction(structuredClone(state), data, base.uid, op);
        const label = op === 'free' ? '무상 재단조 1회' : '예비 수식어와 교체';
        return pick(
          label,
          preview.ok ? '재료 소모 없음' : '레벨을 올리거나 다음 층을 열어 주세요.',
          () =>
            sheet(
              label,
              row('본체', ident(base)) +
                row('결과', preview.description, 'gain') +
                note('재료 장비는 사용하지 않아요.'),
              [confirm(label + ' 확정', () => finish(singleGearAction(state, data, base.uid, op), preview))],
              () => materials(base)
            ),
          !preview.ok
        );
      });
    const options = donors(base).map(donor => {
      const quotes = fusionQuotes(state, data, base.uid, donor.uid);
      return choose(
        donor,
        quotes.length
          ? [
              ...new Set(
                quotes.map(quote => (quote.op === 'quality' ? '품질 향상' : quote.title.split(' · ')[0]))
              ),
            ].join(' / ')
          : '두 장비로 바꿀 수 있는 속성이 없어요.',
        () => methods(base, donor, quotes),
        !quotes.length
      );
    });
    sheet(
      '2 / 3　소모할 장비',
      row('남김', ident(base), 'gain') + note('선택한 장비는 사라지고 그 안의 각인은 돌아와요.', 'loss'),
      [...options, ...singles],
      start
    );
  }

  function methods(base, donor, quotes) {
    const hint = quotes.some(quote => quote.metal)
      ? '승급은 새 장비로 바뀌어요. 도면을 고르면 결과를 미리 볼 수 있어요.'
      : '승급은 같은 등급의 장비 2개와 해금한 상위 도면 2종이 필요해요.';
    sheet(
      '3 / 3　변경할 항목',
      row('남김', ident(base), 'gain') +
        row('소모', ident(donor), 'loss') +
        note('한 가지 작업만 적용돼요. 비용이 부족해도 미리 볼 수 있어요.') +
        note(hint),
      quotes.map(quote =>
        pick(
          operation(quote),
          payment(quote),
          () => {
            const mods = promotionModifiers(state, data, quote);
            const back = () => methods(base, donor, quotes);
            if (!mods.length) {
              return review(base, donor, quote, null, back);
            }
            const preserve = () =>
              sheet(
                '승급 시 남길 수식어',
                row('도면', quote.title) + note('기본 도면의 같은 위치에 수식어 1개를 덮어쓸 수 있어요.'),
                [
                  ...mods.map(affix =>
                    pick(affixLabel(affix, data), affixEffect(affix, data), () =>
                      review(base, donor, quote, affix, preserve)
                    )
                  ),
                  pick('기본 도면 사용', '기존 수식어를 옮기지 않아요.', () =>
                    review(base, donor, quote, null, preserve)
                  ),
                ],
                back
              );
            preserve();
          },
          false,
          quote.affordable ? '' : 'is-short'
        )
      ),
      () => materials(base)
    );
  }

  function review(base, donor, quote, mod, back) {
    // Resolve promotion overrides and excess sockets on a copy even if short
    // on funds. The real transaction still revalidates identity and price.
    const sim = structuredClone(state);
    for (const key of ['gold', 'shards', 'metal']) {
      sim[key] = Math.max(sim[key] || 0, quote[key] || 0);
    }
    const applied = applyFusion(sim, data, quote, mod?.id);
    if (!applied.ok) {
      return sheet('다시 선택해 주세요', note('재료나 비용이 바뀌었어요.'), [], start);
    }
    const result = sim.inventoryGear.find(item => item.uid === base.uid);
    function direct(item) {
      const gear = db(item);
      const stats = gearStats(gear, item);
      const extra = getGearTraitBonuses(gear.slot, item, data).affix;
      return GEAR_STATS.map(([key]) => (stats[key] || 0) + (extra[key] || 0));
    }
    const before = direct(base);
    const after = direct(result);
    const changes = GEAR_STATS.map(([, label], index) =>
      before[index] === after[index]
        ? ''
        : row(label, before[index] + ' → ' + after[index], before[index] < after[index] ? 'gain' : 'loss')
    ).join('');
    sheet(
      '장비 합성 확인',
      row('작업', operation(quote)) +
        row('결과', name(result), 'gain') +
        note(getGearInfo(result, data)) +
        (changes
          ? note('장비 자체 수치 · 각인과 착용 효과 제외') + changes
          : note('장비 자체 수치는 그대로예요.')) +
        row('본체', ident(base)) +
        row('소모', ident(donor), 'loss') +
        row('반환', applied.returned ? '각인 ' + applied.returned + '개 → 보관함' : '') +
        note(
          quote.metal
            ? '본체의 고유 효과도 새 도면으로 교체돼요.'
            : '재료에서 옮기지 않은 속성과 확장 칸은 사라져요.'
        ) +
        bill(quote),
      [
        confirm(
          '장비 1개 소모 · 합성 확정',
          () =>
            finish(applyFusion(state, data, quote, mod?.id), {
              ...quote,
              description: name(result) + ' · ' + getGearInfo(result, data),
            }),
          !quote.affordable
        ),
      ],
      back
    );
  }

  function bench() {
    const bank = (state.extractedAffixes || []).map(affix => affixLabel(affix, data));
    sheet(
      '수식어 세공대',
      row('보관', bank.join(', ') || '없음') + note(guard),
      items.map(item => {
        const jobs = benchQuotes(state, data, item.uid);
        const chooseJob = () =>
          sheet(
            '세공할 항목',
            row('장비', ident(item)),
            jobs.map(job =>
              pick(job.label, payment(job), () => {
                const caution =
                  job.action === 'extract'
                    ? '추출한 수식어는 장비에서 빠져요.'
                    : job.action === 'insert'
                      ? '보관한 수식어 1개를 사용해요.'
                      : '장비는 그대로 남아요.';
                sheet(
                  '세공 확인',
                  row('장비', ident(item)) + row('작업', job.label) + note(caution) + bill(job),
                  [
                    confirm(
                      '세공 확정',
                      () => {
                        const result = applyBench(state, data, job);
                        finish(result, result);
                      },
                      !job.affordable
                    ),
                  ],
                  chooseJob
                );
              })
            ),
            bench
          );
        return choose(item, jobs.length ? '' : '가능한 작업 없음', chooseJob, !jobs.length);
      }),
      start
    );
  }
  start();
}

export function fusionHome(state, data) {
  const items = fusionGears(state, data);
  const book = fusionBook(state, data);
  const pairs = items.filter(base =>
    items.some(donor => donor !== base && data.gearsById[base.id].slot === data.gearsById[donor.id].slot)
  );
  const ready = forbidden => book.list(forbidden).filter(recipe => !recipe.missing.length).length;
  const count = total => (total ? '재료 충족 ' + total + '종' : '재료 확인');
  const card = (
    action,
    title,
    desc,
    badge,
    tone = ''
  ) => `<button type="button" class="fxn-card ${tone}" data-action="${action}">
    <strong>${title}</strong><span>${desc}</span><b>${badge} ›</b></button>`;
  return `<div class="fxn-home">
    <div class="section-head"><span class="section-title">장비</span><span class="muted">파티 공용</span></div>
    ${card('open-fusion', '장비 합성', '같은 부위 2개로 하나를 개선해요.', pairs.length ? '본체 후보 ' + pairs.length + '개' : '조건 보기')}
    <div class="section-head"><span class="section-title">각인</span><span class="muted">보관함에서 선택</span></div>
    ${card('promote-eng', '각인 승급', '같은 각인으로 단계를 올려요.', count(new Set(book.promotions.filter(promotion => promotion.ready).map(promotion => promotion.base.id)).size))}
    ${card('synthesize-mut', '변이 합성', '서로 다른 각인 2개로 새 효과를 얻어요.', count(ready(false)))}
    ${card('fuse-forbidden', '금기 융합', '각인 2개를 합쳐요. 장착 시 저주 2개.', count(ready(true)), 'loss')}
    <div class="fxn-note">마지막 확인 전에는 재료와 재화가 소모되지 않아요.</div>
  </div>`;
}
