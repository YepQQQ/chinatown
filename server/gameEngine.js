import {
  BUILDING_CARD_RULES,
  INITIAL_CASH,
  MAX_ROUNDS,
  SHOP_TILE_RULES,
  SHOP_TYPES,
} from "../shared/constants.js";
import { calculateIncomeRows, formatMoney } from "../shared/rules.js";

import { applyTrade, publicTrade } from "./tradeEngine.js";

export const COUNTER_DRAFT_TTL_MS = 60 * 1000;

export function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function createShopDeck() {
  const remaining = new Map(SHOP_TYPES.map((shop) => [shop.id, shop.size + 3]));
  const totalCount = SHOP_TYPES.reduce((total, shop) => total + shop.size + 3, 0);
  const deck = [];
  let previousShopId = null;

  while (deck.length < totalCount) {
    const available = SHOP_TYPES.filter((shop) => (remaining.get(shop.id) || 0) > 0);
    const repeatShop = available.find((shop) => shop.id === previousShopId);
    const shouldRepeat = repeatShop && Math.random() < 0.34;
    const shop = shouldRepeat
      ? repeatShop
      : available[Math.floor(Math.random() * available.length)];
    const nextCount = remaining.get(shop.id) - 1;
    const copyNumber = shop.size + 3 - nextCount;
    remaining.set(shop.id, nextCount);
    deck.push({ ...shop, cardId: `${shop.id}-${copyNumber}` });
    previousShopId = shop.id;
  }

  return deck;
}

export function addGameEvent(room, text, type = "system") {
  if (!room?.game || !text) return;
  room.game.eventLog ||= [];
  room.game.eventSeq = (room.game.eventSeq || 0) + 1;
  room.game.eventLog.unshift({
    id: room.game.eventSeq,
    round: room.game.round || 1,
    type,
    text,
  });
  if (room.game.eventLog.length > 60) {
    room.game.eventLog.length = 60;
  }
}

export function getOwnedLotSet(room) {
  return new Set(
    Object.values(room.game?.ownedLots || {})
      .flat()
      .map(Number),
  );
}

export function refreshBuildingDeck(room) {
  if (!room?.game) return;
  const ownedLots = getOwnedLotSet(room);
  room.game.buildingDeck = shuffle(
    Array.from({ length: 85 }, (_, index) => index + 1).filter((lotId) => !ownedLots.has(lotId)),
  );
}

export function dealBuildingDrafts(room, rule) {
  refreshBuildingDeck(room);
  room.players.forEach((player) => {
    room.game.buildingDrafts[player.id] = room.game.buildingDeck
      .splice(0, rule.deal)
      .sort((a, b) => a - b);
  });
}

export function createGame(room) {
  const buildingDeck = shuffle(Array.from({ length: 85 }, (_, index) => index + 1));
  const buildingRule = BUILDING_CARD_RULES[room.playerCount][0];
  const buildingDrafts = {};

  room.players.forEach((player) => {
    buildingDrafts[player.id] = buildingDeck.splice(0, buildingRule.deal).sort((a, b) => a - b);
  });

  return {
    round: 1,
    phase: "building-draft",
    buildingDeck,
    shopDeck: createShopDeck(),
    buildingDrafts,
    ownedLots: Object.fromEntries(room.players.map((player) => [player.id, []])),
    buildingSelections: {},
    buildingReady: {},
    shopDrafts: Object.fromEntries(room.players.map((player) => [player.id, []])),
    placedShops: {},
    placedThisRoundLots: new Set(),
    shopReady: {},
    nextRoundReady: {},
    pendingTrades: {},
    counterDrafts: {},
    tradeSeq: 1,
    eventLog: [],
    eventSeq: 0,
    incomeRows: [],
    incomeHistory: {},
    incomeSettled: false,
    buildingKeepCount: buildingRule.keep,
    buildingDealCount: buildingRule.deal,
    shopTileDrawCount: SHOP_TILE_RULES[room.playerCount][0],
  };
}

export function startGameInRoom(room) {
  if (![3, 4].includes(room.players.length)) {
    return "需要 3 到 4 名玩家才能开始。";
  }
  room.phase = "playing";
  room.playerCount = room.players.length;
  room.players.forEach((player) => {
    clearTimeout(player.waitingTimer);
    delete player.waitingTimer;
    player.cash = INITIAL_CASH;
    player.stats = "0 地块 · 0 商铺";
  });
  room.game = createGame(room);
  addGameEvent(room, `对局开始！每位玩家获得初始资金 ${formatMoney(INITIAL_CASH)}。`, "system");
  return null;
}

export function restartGameInRoom(room) {
  if (room?.game?.phase !== "final") return "本局结束后才能再来一局。";
  const { tradeSeq } = room.game;
  const error = startGameInRoom(room);
  if (error) return error;
  room.game.tradeSeq = tradeSeq;
  delete room._botNegotiation;
  delete room._botTradeOfferedRound;
  delete room._botScheduleKey;
  return null;
}

export function activeCounterDrafts(game) {
  const drafts = (game.counterDrafts ||= {});
  const now = Date.now();
  for (const [playerId, byOpponent] of Object.entries(drafts)) {
    for (const [opponentId, draft] of Object.entries(byOpponent)) {
      if (draft.round !== game.round || !Number.isFinite(draft.updatedAt) ||
          now - draft.updatedAt >= COUNTER_DRAFT_TTL_MS) {
        delete byOpponent[opponentId];
      }
    }
    if (!Object.keys(byOpponent).length) delete drafts[playerId];
  }
  return drafts;
}

export function busyTradePlayerIds(game, { previousId, counterPair = [] } = {}) {
  const busy = new Set();
  for (const trade of Object.values(game.pendingTrades || {})) {
    if (trade.id === previousId || (trade.round ?? game.round) !== game.round) continue;
    busy.add(trade.fromId);
    busy.add(trade.toId);
  }
  for (const draft of Object.values(activeCounterDrafts(game)).flatMap(Object.values)) {
    if (counterPair.includes(draft.fromId) && counterPair.includes(draft.toId)) continue;
    busy.add(draft.fromId);
    busy.add(draft.toId);
  }
  return busy;
}

export function expireTrades(room, playerId) {
  const game = room.game;
  const involvesPlayer = ({ fromId, toId }) => !playerId || fromId === playerId || toId === playerId;
  const pending = Object.values(game.pendingTrades || {}).filter(involvesPlayer);
  if (pending.length) (room.expiredTrades ||= []).push(...pending);
  for (const trade of pending) delete game.pendingTrades[trade.id];
  let changed = pending.length > 0;
  const drafts = activeCounterDrafts(game);
  for (const [drafterId, byOpponent] of Object.entries(drafts)) {
    for (const [opponentId, draft] of Object.entries(byOpponent)) {
      if (!involvesPlayer(draft)) continue;
      delete byOpponent[opponentId];
      changed = true;
    }
    if (!Object.keys(byOpponent).length) delete drafts[drafterId];
  }
  return changed;
}

export function publicBuildingLots(room) {
  if (!room.game) return [];
  return room.players.flatMap((player) =>
    (room.game.ownedLots[player.id] || []).map((lotId) => ({
      lotId,
      playerId: player.id,
      name: player.name,
      color: player.color,
    })),
  );
}

export function updatePlayerStats(room) {
  if (!room.game) return;
  room.players.forEach((player) => {
    const lotCount = (room.game.ownedLots[player.id] || []).length;
    const shopCount = Object.values(room.game.placedShops || {}).filter(
      (shop) => shop.ownerId === player.id,
    ).length;
    player.stats = `${lotCount} 地块 · ${shopCount} 商铺`;
  });
}

export function dealShopTilesForRound(room) {
  if (!room?.game) return;
  room.game.phase = "shop-draft";
  room.game.placedThisRoundLots = new Set();
  room.game.shopReady = {};
  room.players.forEach((player) => {
    const existing = room.game.shopDrafts[player.id] || [];
    room.game.shopDrafts[player.id] = [
      ...existing,
      ...room.game.shopDeck.splice(0, room.game.shopTileDrawCount),
    ];
  });
  addGameEvent(room, `第 ${room.game.round} 轮商铺已发放，进入自由交易与开店阶段。`, "shop");
}

export function confirmBuildingDraftForPlayer(room, playerId, kept) {
  if (!room?.game) return { error: "房间不存在。" };
  if (room.game.phase !== "building-draft") return { error: "现在不能确认地块。" };

  const draft = room.game.buildingDrafts[playerId] || [];
  const selected = [...new Set((kept || []).map(Number))]
    .filter((id) => draft.includes(id))
    .sort((a, b) => a - b);

  if (selected.length !== room.game.buildingKeepCount) {
    return { error: `需要保留 ${room.game.buildingKeepCount} 张地块。` };
  }

  room.game.buildingSelections[playerId] = selected;
  room.game.buildingReady[playerId] = true;

  const allReady = room.players.every((player) => room.game.buildingReady[player.id]);
  if (allReady) {
    room.players.forEach((player) => {
      const owned = new Set(room.game.ownedLots[player.id] || []);
      (room.game.buildingSelections[player.id] || []).forEach((lotId) => owned.add(lotId));
      room.game.ownedLots[player.id] = [...owned].sort((a, b) => a - b);
      addGameEvent(
        room,
        `${player.name} 保留地块 ${room.game.buildingSelections[player.id].join("、")}。`,
        "lot",
      );
    });
    refreshBuildingDeck(room);
    updatePlayerStats(room);
    room.game.phase = "building-reveal";
  }

  return { error: null, allReady };
}

export function placeShopTileForPlayer(room, playerId, lotId, shopId) {
  if (!room?.game) return { error: "房间不存在。" };
  if (room.game.phase !== "shop-draft") return { error: "现在不能放置商铺。" };
  if (room.game.shopReady[playerId]) return { error: "你已确认本轮开店完成。" };

  const targetLotId = Number(lotId);
  const ownedLots = (room.game.ownedLots[playerId] || []).map(Number);
  if (!ownedLots.includes(targetLotId)) return { error: "只能放在你自己的地块上。" };
  if (room.game.placedShops[targetLotId]) return { error: "这个地块已经有商铺了。" };

  const hand = room.game.shopDrafts[playerId] || [];
  const shopIndex = hand.findIndex((shop) => shop.id === shopId);
  if (shopIndex < 0) return { error: "你手上没有这个商铺。" };

  const [shop] = hand.splice(shopIndex, 1);
  const player = room.players.find((item) => item.id === playerId);
  room.game.placedShops[targetLotId] = {
    ...shop,
    ownerId: playerId,
    ownerName: player?.name || "玩家",
  };
  (room.game.placedThisRoundLots ??= new Set()).add(targetLotId);
  addGameEvent(room, `${player?.name || "玩家"} 在 ${targetLotId} 号地开了 ${shop.name}。`, "shop");
  updatePlayerStats(room);
  return { error: null };
}

export function undoPlaceShop(room, playerId, lotId) {
  const game = room?.game;
  if (game?.phase !== "shop-draft") return { error: "现在不能撤回商铺。" };
  if (game.shopReady[playerId]) return { error: "你已确认本轮开店完成。" };

  const id = Number(lotId);
  const shop = game.placedShops[id];
  if (!(game.ownedLots[playerId] || []).map(Number).includes(id) || shop?.ownerId !== playerId) {
    return { error: "只能撤回自己地块上的商铺。" };
  }
  if (!game.placedThisRoundLots?.has(id)) return { error: "只能撤回本轮放置且未成交的商铺。" };

  const locked = Object.values(game.pendingTrades || {}).some((trade) =>
    (trade.round ?? game.round) === game.round &&
    [...trade.offer.lots, ...trade.request.lots].includes(id)
  );
  if (locked) return { error: "该地块正在交易报价中，请先处理报价。" };

  const { ownerId, ownerName, ...tile } = shop;
  (game.shopDrafts[playerId] ??= []).push(tile);
  delete game.placedShops[id];
  game.placedThisRoundLots.delete(id);
  addGameEvent(room, `${ownerName} 撤回了 ${id} 号地的${shop.name}。`, "shop");
  updatePlayerStats(room);
  return { error: null };
}

export function executeTrade(room, trade) {
  const error = applyTrade(room, trade);
  if (error) return error;
  for (const lotId of [...trade.offer.lots, ...trade.request.lots]) {
    room.game.placedThisRoundLots?.delete(lotId);
  }
  return null;
}

export function publicGameTrade(room, trade) {
  const proposal = publicTrade(room, trade);
  return trade.reason ? { ...proposal, reason: trade.reason } : proposal;
}

export function settleIncome(room) {
  if (!room?.game || room.game.incomeSettled) return [];
  expireTrades(room);
  const rows = calculateIncomeRows(room.game.placedShops);
  const totals = {};

  rows.forEach((row) => {
    totals[row.playerId] = (totals[row.playerId] || 0) + row.income;
  });

  room.players.forEach((player) => {
    player.cash = (player.cash ?? INITIAL_CASH) + (totals[player.id] || 0);
  });

  room.game.incomeRows = rows;
  room.game.incomeHistory ||= {};
  room.game.incomeHistory[room.game.round] = Object.fromEntries(
    room.players.map((player) => [player.id, totals[player.id] || 0]),
  );
  room.game.incomeSettled = true;
  return rows;
}

export function cancelShopPlacementConfirmForPlayer(room, playerId) {
  if (!room?.game) return { error: "房间不存在。" };
  if (room.game.phase !== "shop-draft") return { error: "当前阶段不能取消确认。" };
  if (!room.game.shopReady?.[playerId]) return { error: null };
  delete room.game.shopReady[playerId];
  return { error: null };
}

export function cancelAgreeNextRoundForPlayer(room, playerId) {
  if (!room?.game) return { error: "房间不存在。" };
  if (room.game.phase !== "income") return { error: "当前阶段不能取消确认。" };
  if (!room.game.nextRoundReady?.[playerId]) return { error: null };
  delete room.game.nextRoundReady[playerId];
  return { error: null };
}

export function confirmShopPlacementForPlayer(room, playerId) {
  if (!room?.game) return { error: "房间不存在。" };
  if (room.game.phase !== "shop-draft") return { error: "现在不能确认开店完成。" };

  room.game.shopReady[playerId] = true;
  const allReady = room.players.every((player) => room.game.shopReady[player.id]);
  if (allReady) {
    settleIncome(room);
    room.players.forEach((player) => {
      const income = (room.game.incomeRows || [])
        .filter((row) => row.playerId === player.id)
        .reduce((total, row) => total + row.income, 0);
      addGameEvent(
        room,
        `${player.name} 第 ${room.game.round} 轮收租 +${formatMoney(income)}。`,
        "income",
      );
    });
    room.game.phase = "income";
  }

  return { error: null, allReady };
}

export function advanceToNextRound(room) {
  const game = room.game;
  expireTrades(room);
  game.round += 1;
  game.placedThisRoundLots = new Set();
  const buildingRule = BUILDING_CARD_RULES[room.playerCount][game.round - 1];
  const shopRule = SHOP_TILE_RULES[room.playerCount][game.round - 1];

  game.phase = "building-draft";
  game.buildingDrafts = {};
  game.buildingSelections = {};
  game.buildingReady = {};
  game.shopReady = {};
  game.nextRoundReady = {};
  game.incomeRows = [];
  game.incomeSettled = false;
  game.buildingKeepCount = buildingRule.keep;
  game.buildingDealCount = buildingRule.deal;
  game.shopTileDrawCount = shopRule;

  dealBuildingDrafts(room, buildingRule);
}

export function agreeNextRoundForPlayer(room, playerId) {
  if (!room?.game) return { error: "房间不存在。" };
  if (room.game.phase !== "income") return { error: "现在还不能进入下一轮。" };

  room.game.nextRoundReady[playerId] = true;
  const allReady = room.players.every((player) => room.game.nextRoundReady[player.id]);

  if (allReady) {
    if (room.game.round >= MAX_ROUNDS) {
      expireTrades(room);
      room.game.phase = "final";
      addGameEvent(room, "6 轮经营结束，进入最终资产排行榜！", "system");
    } else {
      advanceToNextRound(room);
      addGameEvent(room, `进入第 ${room.game.round} 轮。`, "system");
    }
  }

  return { error: null, allReady };
}

export function getFinalScores(room) {
  if (!room?.game) return [];
  const placedShops = Object.values(room.game.placedShops || {});
  const incomeRows = calculateIncomeRows(room.game.placedShops);

  return room.players
    .map((player) => ({
      playerId: player.id,
      name: player.name,
      color: player.color,
      cash: player.cash ?? INITIAL_CASH,
      lotCount: (room.game.ownedLots[player.id] || []).length,
      shopCount: placedShops.filter((shop) => shop.ownerId === player.id).length,
      completeCount: incomeRows.filter((row) => row.playerId === player.id && row.complete).length,
    }))
    .sort((a, b) => (
      b.cash - a.cash
      || b.completeCount - a.completeCount
      || b.shopCount - a.shopCount
      || b.lotCount - a.lotCount
      || a.name.localeCompare(b.name, "zh-Hans-CN")
    ))
    .map((score, index) => ({ ...score, rank: index + 1 }));
}

export function personalGameState(room, playerId) {
  if (!room.game) return null;

  const readyByPhase = {
    "building-draft": room.game.buildingReady,
    "shop-draft": room.game.shopReady,
    income: room.game.nextRoundReady,
  };
  const readyPlayerIds = room.players
    .filter((player) => readyByPhase[room.game.phase]?.[player.id] === true)
    .map((player) => player.id);

  const shopCounts = Object.fromEntries(
    room.players.map((player) => [player.id, (room.game.shopDrafts[player.id] || []).length]),
  );
  const publicShopHands = Object.fromEntries(
    room.players.map((player) => [player.id, room.game.shopDrafts[player.id] || []]),
  );
  const liveIncomeRows = room.game.incomeSettled
    ? (room.game.incomeRows || [])
    : calculateIncomeRows(room.game.placedShops);
  const currentEstimatedTotals = {};
  liveIncomeRows.forEach((row) => {
    currentEstimatedTotals[row.playerId] = (currentEstimatedTotals[row.playerId] || 0) + row.income;
  });
  const prevRoundRecord = room.game.round > 1
    ? room.game.incomeHistory?.[room.game.round - 1] || null
    : null;
  const playerIncomeSummary = Object.fromEntries(
    room.players.map((player) => [
      player.id,
      {
        currentEstimated: currentEstimatedTotals[player.id] || 0,
        lastRound: prevRoundRecord ? (prevRoundRecord[player.id] ?? 0) : null,
        settledThisRound: Boolean(room.game.incomeSettled),
      },
    ]),
  );
  const pendingTrades = Object.values(room.game.pendingTrades || {}).filter(
    (trade) => (trade.round ?? room.game.round) === room.game.round,
  );
  const outgoing = pendingTrades.find((trade) => trade.fromId === playerId);
  const counterDraft = Object.values(activeCounterDrafts(room.game)[playerId] || {})[0];
  const activeCounterRemainingMs = counterDraft
    ? Math.max(0, counterDraft.updatedAt + COUNTER_DRAFT_TTL_MS - Date.now())
    : 0;

  return {
    round: room.game.round,
    phase: room.game.phase,
    readyPlayerIds,
    busyTradePlayerIds: [...busyTradePlayerIds(room.game)],
    outgoingPendingTrade: outgoing ? publicGameTrade(room, outgoing) : null,
    activeCounterTradeId: counterDraft?.id ?? null,
    activeCounterRemainingMs,
    pendingIncomingTrades: pendingTrades
      .filter((trade) => trade.toId === playerId)
      .map((trade) => publicGameTrade(room, trade)),
    buildingCards: room.game.buildingSelections[playerId] || room.game.buildingDrafts[playerId] || [],
    keptBuildingIds: room.game.buildingSelections[playerId] || [],
    buildingConfirmed: Boolean(room.game.buildingReady?.[playerId]),
    buildingReadyCount: Object.keys(room.game.buildingReady || {}).length,
    buildingKeepCount: room.game.buildingKeepCount,
    buildingDealCount: room.game.buildingDealCount,
    publicLots: publicBuildingLots(room),
    ownLotIds: room.game.ownedLots[playerId] || [],
    shopCards: room.game.shopDrafts[playerId] || [],
    publicShopHands,
    placedShops: room.game.placedShops || {},
    placedThisRoundLots: [...(room.game.placedThisRoundLots || [])],
    shopPlacementConfirmed: Boolean(room.game.shopReady?.[playerId]),
    shopReadyCount: Object.keys(room.game.shopReady || {}).length,
    shopReadyPlayerIds: room.players
      .filter((player) => room.game.shopReady?.[player.id] === true)
      .map((player) => player.id),
    nextRoundConfirmed: Boolean(room.game.nextRoundReady?.[playerId]),
    nextRoundReadyCount: Object.keys(room.game.nextRoundReady || {}).length,
    nextRoundReadyPlayerIds: room.players
      .filter((player) => room.game.nextRoundReady?.[player.id] === true)
      .map((player) => player.id),
    playerShopCounts: shopCounts,
    playerIncomeSummary,
    incomeHistory: room.game.incomeHistory || {},
    cash: room.players.find((player) => player.id === playerId)?.cash ?? INITIAL_CASH,
    incomeRows: room.game.incomeRows || [],
    incomeSettled: Boolean(room.game.incomeSettled),
    eventLog: room.game.eventLog || [],
    finalScores: room.game.phase === "final" ? getFinalScores(room) : [],
    shopTileDrawCount: room.game.shopTileDrawCount,
    deckRemaining: room.game.buildingDeck.length,
  };
}
