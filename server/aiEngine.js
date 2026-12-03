import { INITIAL_CASH, LOT_NEIGHBORS, MAX_ROUNDS, SHOP_BY_ID, TRADE_CASH_LIMIT } from "../shared/constants.js";
import {
  calculateIncomeRows,
  countShopCards,
  getIncomeForBusinessSize,
  getShopComponentIds,
  partitionShopComponent,
  tradeHasContent,
  tradeSideText,
} from "../shared/rules.js";
import { validateTrade } from "./tradeEngine.js";

const neighbors = (id) => LOT_NEIGHBORS.get(Number(id)) || [];

export function chooseBotBuildingDraft(room, botId) {
  const draft = [...new Set(room.game?.buildingDrafts?.[botId] || [])].map(Number);
  const owned = new Set((room.game?.ownedLots?.[botId] || []).map(Number));
  const selected = new Set();
  const keep = Math.min(room.game?.buildingKeepCount || 0, draft.length);
  while (selected.size < keep) {
    let best = null;
    let bestScore = -Infinity;
    for (const id of draft) {
      if (selected.has(id)) continue;
      const adjacent = neighbors(id);
      const score = adjacent.filter((other) => owned.has(other)).length * 14
        + adjacent.filter((other) => selected.has(other)).length * 10
        + adjacent.filter((other) => draft.includes(other) && !selected.has(other)).length * 4
        + adjacent.length + Math.random() * 0.001;
      if (score > bestScore) { best = id; bestScore = score; }
    }
    selected.add(best);
  }
  return [...selected].sort((a, b) => a - b);
}

function connectedGroups(lots) {
  const remaining = new Set(lots);
  const groups = [];
  for (const start of remaining) {
    const group = [start];
    remaining.delete(start);
    for (const lot of group) {
      for (const next of neighbors(lot)) {
        if (remaining.delete(next)) group.push(next);
      }
    }
    groups.push(group);
  }
  return groups;
}

function businessIncome(lots, size) {
  return partitionShopComponent(lots, size).reduce(
    (sum, chunk) => sum + getIncomeForBusinessSize(chunk.length, size), 0,
  );
}

function visitConnectedFootprints(group, size, placed, maxCards, visit) {
  const groupSet = new Set(group);
  const seen = new Set();
  function search(lots, cardsNeeded) {
    if (cardsNeeded > maxCards) return false;
    const key = [...lots].sort((a, b) => a - b).join(",");
    if (seen.has(key)) return false;
    seen.add(key);
    if (lots.size === size) return visit(lots, cardsNeeded);
    for (const next of new Set([...lots].flatMap(neighbors))) {
      if (groupSet.has(next) && !lots.has(next)
        && search(new Set([...lots, next]), cardsNeeded + Number(!placed[next]))) return true;
    }
    return false;
  }
  return group.some((lot) => search(new Set([lot]), Number(!placed[lot])));
}

function findImmediateCompleteChainMove(owned, placed, hand, playerId) {
  let best = null;
  let bestScore = -Infinity;
  for (const [shopId, count] of Object.entries(hand)) {
    const size = SHOP_BY_ID[shopId]?.size;
    if (!size || count < 1) continue;
    const eligible = owned.filter((lot) => !placed[lot]
      || (placed[lot].ownerId === playerId && placed[lot].id === shopId));
    for (const group of connectedGroups(eligible)) {
      const empty = group.filter((lot) => !placed[lot]);
      if (!empty.length || group.length < size || group.length - empty.length + count < size) continue;
      const built = group.filter((lot) => placed[lot]);
      const oldComplete = partitionShopComponent(built, size).filter((chunk) => chunk.length === size).length;
      const oldIncome = businessIncome(built, size);
      visitConnectedFootprints(group, size, placed, count, (lots, cardsNeeded) => {
        if (!cardsNeeded) return false;
        const footprint = [...lots].filter((lot) => !placed[lot]);
        const expanded = [...built, ...footprint];
        const fullCount = partitionShopComponent(expanded, size).filter((chunk) => chunk.length === size).length;
        if (fullCount <= oldComplete) return false;
        const rentPerCard = (businessIncome(expanded, size) - oldIncome) / cardsNeeded;
        for (const lotId of footprint) {
          const adjacent = neighbors(lotId);
          const score = rentPerCard
            + adjacent.filter((lot) => lots.has(lot) && placed[lot]).length * 0.1
            + adjacent.filter((lot) => lots.has(lot)).length * 0.01;
          if (score > bestScore) {
            best = { lotId, shopId };
            bestScore = score;
          }
        }
        return false;
      });
    }
  }
  return best;
}

function chooseReservedShopMove(owned, placed, hand, playerId, round) {
  let best = null;
  let bestPriority = 0;
  for (const [shopId, count] of Object.entries(hand)) {
    const size = SHOP_BY_ID[shopId]?.size;
    if (!size || count < 1) continue;
    const eligible = owned.filter((lot) => !placed[lot]
      || (placed[lot].ownerId === playerId && placed[lot].id === shopId));
    const groups = connectedGroups(eligible);
    const hasUnfinishedChain = groups.some((group) => partitionShopComponent(
      group.filter((lot) => placed[lot]), size,
    ).some((chunk) => chunk.length < size));
    for (const group of groups) {
      const built = group.filter((lot) => placed[lot]);
      const groupSet = new Set(group);
      for (const lotId of group) {
        if (placed[lotId]) continue;
        const adjacent = neighbors(lotId);
        const adjacentChains = adjacent.filter((lot) => groupSet.has(lot) && placed[lot])
          .map((lot) => getShopComponentIds(placed, lot));
        const joined = new Set(adjacentChains.flat());
        const anchor = group.length >= 3 && count + built.length >= 3 && size <= group.length + 1
          && (built.length === 0 || (built.length === 1 && joined.size === 1));
        const latePair = round >= MAX_ROUNDS - 1 && group.length >= 2 && count + built.length >= 2
          && (built.length === 0 || (built.length === 1 && joined.size === 1));
        const deadEnd = round >= 3 && size <= 4 && count === 1 && !hasUnfinishedChain
          && adjacent.length > 0 && adjacent.every((lot) => placed[lot] && placed[lot].ownerId !== playerId);
        const extendsChain = joined.size < size && adjacentChains.some((chain) => chain.length >= 2);
        const priority = extendsChain ? 30 : anchor ? 20 : latePair ? 10 : deadEnd ? 1 : 0;
        if (!priority) continue;
        const score = priority + joined.size * 0.1 + adjacent.filter((lot) => groupSet.has(lot)).length * 0.01;
        if (score > bestPriority) {
          bestPriority = score;
          best = { lotId, shopId };
        }
      }
    }
  }
  return best;
}

function chooseFinalShopMove(owned, placed, hand, playerId) {
  const empty = owned.filter((lot) => !placed[lot]);
  if (!empty.length || !Object.keys(hand).length) return null;
  const board = Object.fromEntries(owned.filter((lot) => placed[lot]).map((lot) => [lot, placed[lot]]));
  // Compare completed layouts with a bounded beam so late runs stay responsive.
  const initialIncome = calculateIncomeRows(board).reduce((sum, row) => sum + row.income, 0);
  const depth = Math.min(empty.length, Object.values(hand).reduce((sum, count) => sum + count, 0));
  let layouts = [{ board, empty, hand, income: initialIncome, continuity: 0, firstMove: null }];
  const cachedIncome = new Map();
  const incomeFor = (lots, size) => {
    const key = `${size}:${lots.join(",")}`;
    if (!cachedIncome.has(key)) cachedIncome.set(key, businessIncome(lots, size));
    return cachedIncome.get(key);
  };
  for (let step = 0; step < depth; step += 1) {
    const next = [];
    const seen = new Set();
    for (const layout of layouts) {
      for (const [shopId, count] of Object.entries(layout.hand)) {
        if (!count || !SHOP_BY_ID[shopId]) continue;
        const shop = SHOP_BY_ID[shopId];
        for (const lotId of layout.empty) {
          const nextBoard = { ...layout.board, [lotId]: { ...shop, ownerId: playerId } };
          const key = empty.map((lot) => nextBoard[lot]?.id || "").join(",");
          if (seen.has(key)) continue;
          seen.add(key);
          const joined = getShopComponentIds(nextBoard, lotId);
          const before = connectedGroups(joined.filter((lot) => lot !== lotId));
          const income = layout.income + incomeFor(joined, shop.size)
            - before.reduce((sum, group) => sum + incomeFor(group.sort((a, b) => a - b), shop.size), 0);
          next.push({
            board: nextBoard,
            empty: layout.empty.filter((lot) => lot !== lotId),
            hand: { ...layout.hand, [shopId]: count - 1 },
            income,
            continuity: layout.continuity + joined.length - 1,
            firstMove: layout.firstMove || { lotId, shopId },
          });
        }
      }
    }
    if (!next.length) break;
    next.sort((a, b) => b.income - a.income || b.continuity - a.continuity);
    layouts = next.slice(0, 12);
  }
  return layouts[0].firstMove;
}

export function chooseNextBotShopMove(room, botId, { onlyComplete = false, strategic = false } = {}) {
  const game = room.game;
  if (!game) return null;
  if (onlyComplete || strategic) {
    const placed = game.placedShops || {};
    if (onlyComplete) {
      const { lots, hand } = tradableAssets(game, { id: botId });
      return findImmediateCompleteChainMove(lots, placed, hand, botId);
    }
    const owned = (game.ownedLots?.[botId] || []).map(Number);
    const hand = countShopCards(game.shopDrafts?.[botId] || []);
    const round = game.round ?? 1;
    if (round >= MAX_ROUNDS) return chooseFinalShopMove(owned, placed, hand, botId);
    const complete = findImmediateCompleteChainMove(owned, placed, hand, botId);
    if (complete) return complete;
    return chooseReservedShopMove(owned, placed, hand, botId, round);
  }
  const empty = (game.ownedLots?.[botId] || []).map(Number).filter((id) => !game.placedShops?.[id]);
  const shopIds = [...new Set((game.shopDrafts?.[botId] || []).map((shop) => shop.id))];
  if (!empty.length || !shopIds.length) return null;
  let best = null;
  let bestScore = -Infinity;
  for (const lotId of empty) for (const shopId of shopIds) {
    const shop = SHOP_BY_ID[shopId];
    if (!shop) continue;
    const before = game.placedShops || {};
    const after = { ...before, [lotId]: { id: shopId, ownerId: botId } };
    const merged = getShopComponentIds(after, lotId);
    const oldComponents = new Set();
    let oldIncome = 0;
    let oldCompleteCount = 0;
    let oldHasIncomplete = false;
    for (const id of merged) {
      if (id === lotId || oldComponents.has(id)) continue;
      const component = getShopComponentIds(before, id);
      component.forEach((member) => oldComponents.add(member));
      for (const chunk of partitionShopComponent(component, shop.size)) {
        oldIncome += getIncomeForBusinessSize(chunk.length, shop.size);
        if (chunk.length >= shop.size) oldCompleteCount += 1;
        else oldHasIncomplete = true;
      }
    }
    const afterChunks = partitionShopComponent(merged, shop.size);
    const newIncome = afterChunks.reduce(
      (sum, chunk) => sum + getIncomeForBusinessSize(chunk.length, shop.size),
      0,
    );
    const newCompleteCount = afterChunks.filter((chunk) => chunk.length >= shop.size).length;
    const newLotChunk = afterChunks.find((chunk) => chunk.includes(lotId)) || [lotId];
    const completedNewChain = newCompleteCount > oldCompleteCount;
    const extendedIncomplete = oldHasIncomplete && newLotChunk.length >= 2;
    const adjacent = neighbors(lotId);
    const score = newIncome - oldIncome
      + (completedNewChain ? 15 : 0)
      + (extendedIncomplete ? 6 : 0)
      + (adjacent.some((id) => empty.includes(id) && id !== lotId) ? 2 : 0)
      + Math.random() * 0.001;
    if (score > bestScore) { bestScore = score; best = { lotId, shopId }; }
  }
  return best;
}

function remainingYears(game) {
  return Math.max(1, MAX_ROUNDS - (game.round ?? 1) + 1);
}

function readPosition(game, playerId) {
  const lots = (game.ownedLots?.[playerId] || []).map(Number);
  return {
    lots,
    placed: Object.fromEntries(lots.filter((lot) => game.placedShops?.[lot])
      .map((lot) => [lot, game.placedShops[lot]])),
    hand: countShopCards(game.shopDrafts?.[playerId] || []),
  };
}

function positionValue({ lots, placed, hand }, years) {
  const groups = connectedGroups(lots.filter((lot) => !placed[lot]));
  let value = lots.length * 3 + Object.values(hand).reduce((sum, count) => sum + count * 2, 0);
  value += calculateIncomeRows(placed).reduce((sum, row) => sum + row.income * years, 0);
  for (const group of groups) {
    // Standalone pairs gain flexibility. Pairs beside an operating shop already
    // receive a premium if they improve a compatible chain below.
    const attached = group.some((lot) => neighbors(lot).some((next) => placed[next]));
    const expansion = [0, 0, attached ? 0 : 2.5, 5, 10, 17, 24];
    value += expansion[Math.min(group.length, 6)] * (years - 1) / (MAX_ROUNDS - 1);
  }
  const plans = [];
  for (const [shopId, count] of Object.entries(hand)) {
    const size = SHOP_BY_ID[shopId]?.size;
    if (!count || !size) continue;
    let best = null;
    for (const group of connectedGroups(lots.filter((lot) => !placed[lot] || placed[lot].id === shopId))) {
      const built = group.filter((lot) => placed[lot]);
      const vacant = group.filter((lot) => !placed[lot]);
      if (!vacant.length || built.length >= size) continue;
      if (group.length < size && (years === 1 || group.length < Math.max(3, size - 1))) continue;
      let reachable = Math.min(size, built.length + Math.min(vacant.length, count));
      if (reachable < 2) continue;
      if (reachable === size && vacant.length > count && connectedGroups(built).length > 1
        && !visitConnectedFootprints(group, size, placed, count, () => true)) reachable -= 1;

      // Charge a slot's standalone rent before valuing the chain. Missing tiles or
      // space reduce projected rent until the corresponding deal actually fills the gap.
      const current = businessIncome(built, size);
      const slots = size - built.length;
      const upside = getIncomeForBusinessSize(size, size) - current - slots;
      const confidence = reachable === size ? 0.85 : years === 1 ? 0 : 0.55 * (reachable / size) ** 2;
      const premium = upside * years * confidence * (group.length >= size ? 1 : 0.35);
      if (premium > (best?.premium ?? 0)) best = { premium, vacant };
    }
    if (best) plans.push(best);
  }
  // Different shop types compete for the same vacant lots.
  const claimed = new Set();
  for (const { premium, vacant } of plans.sort((a, b) => b.premium - a.premium)) {
    if (vacant.some((lot) => claimed.has(lot))) continue;
    vacant.forEach((lot) => claimed.add(lot));
    value += premium;
  }
  return value;
}

const emptySide = () => ({ lots: [], shops: {}, cash: 0 });

function tradeValuer(game, playerId) {
  const position = readPosition(game, playerId);
  const years = remainingYears(game);
  const before = positionValue(position, years);
  const cache = new Map();
  return (outgoing, incoming) => {
    const key = JSON.stringify([outgoing.lots, outgoing.shops, incoming.lots, incoming.shops]);
    if (!cache.has(key)) {
      const lots = position.lots.filter((lot) => !outgoing.lots.includes(lot)).concat(incoming.lots);
      const placed = { ...position.placed };
      for (const lot of outgoing.lots) delete placed[lot];
      for (const lot of incoming.lots) {
        if (game.placedShops?.[lot]) placed[lot] = { ...game.placedShops[lot], ownerId: playerId };
      }
      const hand = { ...position.hand };
      for (const [id, count] of Object.entries(outgoing.shops)) hand[id] = (hand[id] || 0) - count;
      for (const [id, count] of Object.entries(incoming.shops)) hand[id] = (hand[id] || 0) + count;
      cache.set(key, positionValue({ lots, placed, hand }, years) - before);
    }
    return cache.get(key);
  };
}

export function evaluateBotTrade(room, record) {
  const { game } = room;
  const { offer, request, fromId, toId } = record;
  const bot = room.players.find((player) => player.id === toId);
  const proposer = room.players.find((player) => player.id === fromId);
  const valueForBot = tradeValuer(game, toId);
  const cashDelta = offer.cash - request.cash;
  let gain = valueForBot(request, offer) + cashDelta;
  if (!proposer?.isBot) {
    // A connected vacant lot commands a higher asking price when it fits the
    // buyer's holdings. Preserve the bot's own reservation price if it's higher.
    const buyerLots = new Set((game.ownedLots?.[fromId] || []).map(Number)
      .filter((lot) => !offer.lots.includes(lot)));
    const vacant = request.lots.filter((lot) => !game.placedShops?.[lot]);
    const askingPrice = vacant.reduce((sum, lot) => sum + 3
      + (neighbors(lot).some((next) => buyerLots.has(next)) ? 2.5 : 0), 0);
    if (askingPrice) {
      const loseVacantLots = { ...emptySide(), lots: vacant };
      gain -= Math.max(0, askingPrice + valueForBot(loseVacantLots, emptySide()));
    }
  }

  const personality = bot?.aiPersonality;
  const cashWeight = personality === "abacus" ? 1.2 : 1;
  gain += cashDelta * (cashWeight - 1);
  if (personality === "tycoon" && offer.lots.length && valueForBot(emptySide(), offer) > 5.5) gain += 3;
  if (personality === "neighbor" && !offer.cash && !request.cash && tradeHasContent({ offer, request })) gain += 1;
  const tolerance = room.aiDifficulty === "easy" ? 3 : room.aiDifficulty === "sharp" ? 0 : 1;
  if (gain >= -tolerance - 1e-9) return { accept: true };

  const decline = { accept: false, reason: "觉得这笔报价差距太大，婉拒了交易。" };
  const shortfall = Math.max(1, Math.ceil((-gain - 1e-9) / cashWeight));
  if (shortfall > 28 || !proposer || !bot) return decline;

  const extraCash = Math.min(shortfall, Math.min(proposer.cash ?? INITIAL_CASH, TRADE_CASH_LIMIT) - offer.cash);
  const reducedCash = shortfall - extraCash;
  if (extraCash < 0 || reducedCash > request.cash || request.cash > (bot.cash ?? INITIAL_CASH)) return decline;
  const counterTrade = {
    offer: { ...request, cash: request.cash - reducedCash },
    request: { ...offer, cash: offer.cash + extraCash },
  };
  if (!tradeHasContent(counterTrade)) return decline;

  const hint = [
    extraCash ? `你再加 ${extraCash} 万` : "",
    reducedCash ? `我少出 ${reducedCash} 万` : "",
  ].filter(Boolean).join("、");
  return { accept: false, reason: `觉得差了点意思，${hint}就成交，你看行吗？`, counterTrade };
}

function tradableAssets(game, player) {
  const lots = (game.ownedLots?.[player.id] || []).map(Number);
  const hand = countShopCards(game.shopDrafts?.[player.id] || []);
  const reservedLots = new Set();
  let cash = player.cash ?? INITIAL_CASH;
  for (const trade of Object.values(game.pendingTrades || {})) {
    if ((trade.round ?? game.round) !== game.round) continue;
    const side = trade.fromId === player.id ? trade.offer : trade.toId === player.id ? trade.request : null;
    if (!side) continue;
    side.lots.forEach((lot) => reservedLots.add(lot));
    for (const [id, count] of Object.entries(side.shops)) hand[id] = (hand[id] || 0) - count;
    cash -= side.cash;
  }
  return {
    lots: lots.filter((lot) => !reservedLots.has(lot)),
    hand,
    cash: Math.max(0, Math.min(TRADE_CASH_LIMIT, Math.floor(cash))),
  };
}

function findTradeBetween(room, bot, target, excluded) {
  const { game } = room;
  const botAssets = tradableAssets(game, bot);
  const targetAssets = tradableAssets(game, target);
  const botLotSet = new Set((game.ownedLots?.[bot.id] || []).map(Number));
  const vacant = botAssets.lots.filter((lot) => !game.placedShops?.[lot]);
  const isolated = vacant.filter((lot) => neighbors(lot).every((next) => !botLotSet.has(next)));
  const botValue = tradeValuer(game, bot.id);
  const targetValue = tradeValuer(game, target.id);
  const blank = emptySide();
  const giveLots = vacant.map((lot) => ({ ...blank, lots: [lot] }));
  const giveShops = Object.keys(botAssets.hand).filter((id) => botAssets.hand[id] > 0)
    .map((id) => ({ ...blank, shops: { [id]: 1 } }));
  const targetLotSet = new Set((game.ownedLots?.[target.id] || []).map(Number));
  const minTargetGain = target.isBot ? 0.01 : 0;
  let best = null;

  function consider(offer, request, reason) {
    const botGain = botValue(offer, request);
    const targetGain = targetValue(request, offer);
    if (botGain + targetGain <= 0.25) return false;
    const targetCashWeight = target.aiPersonality === "abacus" && targetGain >= minTargetGain ? 1.2 : 1;
    const botCashWeight = bot.aiPersonality === "abacus" && botGain >= 0.01 ? 1.2 : 1;
    const lower = Math.max(-targetAssets.cash, Math.ceil((minTargetGain - targetGain) / targetCashWeight - 1e-9));
    const upper = Math.min(botAssets.cash, Math.floor((botGain - 0.01) / botCashWeight + 1e-9));
    if (lower > upper) return false;
    const balance = Math.round((botGain - targetGain) / 2);
    const cash = Math.max(lower, Math.min(upper, balance));
    const trade = {
      offer: { ...offer, cash: Math.max(0, cash) },
      request: { ...request, cash: Math.max(0, -cash) },
    };
    // Fewer assets are easier to agree on when two offers generate similar value.
    const score = botGain + targetGain + Math.min(botGain - cash, targetGain + cash) * 0.25
      - (offer.lots.length + Object.keys(offer.shops).length) * 0.35;
    if (excluded?.has(JSON.stringify([bot.id, target.id, trade]))) return false;
    if (best && score <= best.score) return true;
    if (validateTrade(room, { fromId: bot.id, toId: target.id, ...trade })) return false;
    best = {
      score, trade, reason,
      note: `${bot.name || "掌柜"}：${reason}，我出${tradeSideText(trade.offer)}，想换${tradeSideText(trade.request)}。`,
    };
    return true;
  }

  for (const lot of targetAssets.lots) {
    const ownedNeighbors = neighbors(lot).filter((next) => botLotSet.has(next));
    if (!ownedNeighbors.length) continue;
    const request = { ...blank, lots: [lot] };
    const operatingShop = game.placedShops?.[lot];
    if (operatingShop && !ownedNeighbors.some((next) => !game.placedShops[next]
      || game.placedShops[next].id === operatingShop.id)) continue;
    const cashReason = operatingShop
      ? `想收下#${lot}的商铺，把我的同类店接成连锁`
      : `想加价收下#${lot}这块地，给我的连锁商铺扩建`;
    const cashWorks = consider(blank, request, cashReason);
    for (const offer of giveLots) {
      const [giveLot] = offer.lots;
      const fitsTarget = neighbors(giveLot).some((next) => next !== lot && targetLotSet.has(next));
      if (fitsTarget) {
        consider(offer, request, "互换手边这两块地，咱们都能把商铺连起来");
      } else if (!cashWorks && isolated.includes(giveLot)) {
        consider(offer, request, `愿拿闲置空地折价，换你手里能扩店的#${lot}地块`);
      }
    }
    if (cashWorks) continue;
    for (const offer of giveShops) {
      if (targetValue(request, offer) <= targetValue(request, blank) + 2) continue;
      const reason = `愿拿你缺的商铺牌折价，换来#${lot}扩建连锁`;
      if (consider(offer, request, reason)) continue;
      for (const giveLot of isolated) {
        consider({ ...offer, lots: [giveLot] }, request, "用你缺的商铺牌搭上闲地，换一块能扩店的地");
      }
    }
  }

  for (const [id, count] of Object.entries(targetAssets.hand)) {
    if (count < 1 || !SHOP_BY_ID[id]) continue;
    const request = { ...blank, shops: { [id]: 1 } };
    if (botValue(blank, request) <= 2.25) continue;
    const cashWorks = consider(blank, request, `我在筹备${SHOP_BY_ID[id].name}连锁，想出价收一张商铺牌`);
    for (const offer of giveShops) {
      if (offer.shops[id] || targetValue(blank, offer) <= 2.25) continue;
      consider(offer, request, "咱们各换一张缺的商铺牌，两家都能扩连锁");
    }
    if (!cashWorks) {
      for (const lot of isolated) {
        consider({ ...blank, lots: [lot] }, request, "我愿用暂时空着的地，换一张连锁急缺的商铺牌");
      }
    }
  }
  return best;
}

export function proposeBotTrade(room, botId, targetId, excluded) {
  if (room.game?.phase !== "shop-draft" || botId === targetId) return null;
  const bot = room.players.find((player) => player.id === botId);
  const target = room.players.find((player) => player.id === targetId);
  if (!bot || !target) return null;
  const candidate = findTradeBetween(room, bot, target, excluded);
  if (!candidate) return null;
  const { trade, reason, note } = candidate;
  return { trade, reason, note };
}

export function findBestBotToBotTrade(room) {
  if (room.game?.phase !== "shop-draft") return null;
  const bots = room.players.filter((player) => player.isBot && !room.game.shopReady?.[player.id]);
  let best = null;
  for (const from of bots) {
    for (const to of bots) {
      if (from === to) continue;
      const candidate = findTradeBetween(room, from, to);
      if (candidate && (!best || candidate.score > best.score)) {
        best = { ...candidate, fromId: from.id, toId: to.id };
      }
    }
  }
  if (!best) return null;
  const { fromId, toId, trade, reason } = best;
  return { fromId, toId, ...trade, reason };
}
