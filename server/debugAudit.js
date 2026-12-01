import {
  BUILDING_CARD_RULES,
  INITIAL_CASH,
  MAX_ROUNDS,
  PLAYER_COLORS,
  SHOP_BY_ID,
  SHOP_TILE_RULES,
  SHOP_TYPES,
} from "../shared/constants.js";
import { calculateIncomeRows, formatMoney, getNeighborIds } from "../shared/rules.js";
import {
  addGameEvent,
  advanceToNextRound,
  createGame,
  dealShopTilesForRound,
  getFinalScores,
  refreshBuildingDeck,
  settleIncome,
  updatePlayerStats,
} from "./gameEngine.js";
import { applyTrade } from "./tradeEngine.js";

export function isTestSocket(socket) {
  return process.env.DISABLE_TEST_MODE !== "1" && socket?.handshake?.auth?.testMode === "1";
}

export function assertTestHost(socket, room) {
  if (process.env.DISABLE_TEST_MODE === "1") return "服务器已关闭测试模式。";
  if (!isTestSocket(socket)) return "未开启测试模式（请在网址后加 ?test=1）。";
  if (!room) return "请先创建房间。";
  if (room.hostId !== socket.data.playerId) return "只有房主可以使用测试辅助。";
  return null;
}

export function fillRoomWithTestPlayers(room, store, targetCount = 4) {
  if (room.phase !== "waiting") return "游戏已开始，不能再补玩家。";
  const max = Math.min(room.maxPlayers || 4, Math.max(3, targetCount));
  while (room.players.length < max) {
    const { error } = store.addBotToRoom(room.code);
    if (error) return error;
  }
  return null;
}

export function autoKeepBuildingDrafts(room) {
  if (!room?.game) return "游戏尚未开始。";
  if (room.game.phase !== "building-draft") return null;

  room.players.forEach((player) => {
    if (room.game.buildingReady[player.id]) return;
    const draft = room.game.buildingDrafts[player.id] || [];
    const kept = draft.slice(0, room.game.buildingKeepCount).sort((a, b) => a - b);
    room.game.buildingSelections[player.id] = kept;
    room.game.buildingReady[player.id] = true;
  });

  room.players.forEach((player) => {
    const owned = new Set(room.game.ownedLots[player.id] || []);
    (room.game.buildingSelections[player.id] || []).forEach((lotId) => owned.add(lotId));
    room.game.ownedLots[player.id] = [...owned].sort((a, b) => a - b);
  });

  refreshBuildingDeck(room);
  updatePlayerStats(room);
  room.game.phase = "building-reveal";
  return null;
}

export function dealShopDraftsNow(room) {
  if (!room?.game) return "游戏尚未开始。";
  if (room.game.phase === "building-draft") {
    const err = autoKeepBuildingDrafts(room);
    if (err) return err;
  }
  if (room.game.phase !== "building-reveal") return null;
  dealShopTilesForRound(room);
  return null;
}

export function settleShopDraftNow(room) {
  if (!room?.game) return "游戏尚未开始。";
  if (room.game.phase === "building-draft" || room.game.phase === "building-reveal") {
    const err = dealShopDraftsNow(room);
    if (err) return err;
  }
  if (room.game.phase !== "shop-draft") return null;

  room.players.forEach((player) => {
    room.game.shopReady[player.id] = true;
  });
  settleIncome(room);
  room.players.forEach((player) => {
    const income = (room.game.incomeRows || [])
      .filter((row) => row.playerId === player.id)
      .reduce((total, row) => total + row.income, 0);
    addGameEvent(room, `${player.name} 第 ${room.game.round} 轮收租 +${formatMoney(income)}。`, "income");
  });
  room.game.phase = "income";
  return null;
}

export function advanceIncomeNow(room) {
  if (!room?.game) return "游戏尚未开始。";
  if (room.game.phase !== "income") {
    const err = settleShopDraftNow(room);
    if (err) return err;
  }
  if (room.game.round >= MAX_ROUNDS) {
    room.game.phase = "final";
    addGameEvent(room, "6 轮经营结束，进入最终结算。", "system");
    return null;
  }
  advanceToNextRound(room);
  addGameEvent(room, `测试跳入第 ${room.game.round} 轮。`, "system");
  return null;
}

export function jumpToRound(room, targetRound) {
  if (!room?.game) return "游戏尚未开始。";
  const round = Math.max(1, Math.min(MAX_ROUNDS, Number(targetRound) || 1));
  while (room.game.round < round && room.game.phase !== "final") {
    const err = advanceIncomeNow(room);
    if (err) return err;
  }
  return null;
}

export function finishGameNow(room) {
  if (!room?.game) return "游戏尚未开始。";
  while (room.game.phase !== "final") {
    const err = advanceIncomeNow(room);
    if (err) return err;
  }
  return null;
}

function consumeShopCardsForTest(room, preferredPlayerId, shopId, count) {
  const taken = [];
  const takeFrom = (list) => {
    while (taken.length < count) {
      const idx = list.findIndex((item) => item.id === shopId);
      if (idx < 0) break;
      taken.push(list.splice(idx, 1)[0]);
    }
  };
  takeFrom(room.game.shopDrafts[preferredPlayerId] || []);
  takeFrom(room.game.shopDeck || []);
  room.players.forEach((player) => {
    if (player.id !== preferredPlayerId) takeFrom(room.game.shopDrafts[player.id] || []);
  });
  return taken;
}

export function placeTestChain(room, playerId) {
  if (!room?.game) return "游戏尚未开始。";
  if (room.game.phase === "building-draft" || room.game.phase === "building-reveal") {
    const err = dealShopDraftsNow(room);
    if (err) return err;
  }
  if (room.game.phase !== "shop-draft") return "请先回到商铺放置阶段再测试连锁。";

  const player = room.players.find((item) => item.id === playerId) || room.players[0];
  const chainLots = [6, 7, 8];
  const teaShop = SHOP_BY_ID.tea;

  const cards = consumeShopCardsForTest(room, player.id, teaShop.id, chainLots.length);
  if (cards.length < chainLots.length) return "牌堆里茶馆数量不足，无法构造 3 连茶馆。";

  room.players.forEach((other) => {
    if (other.id === player.id) return;
    room.game.ownedLots[other.id] = (room.game.ownedLots[other.id] || []).filter(
      (id) => !chainLots.includes(id),
    );
  });

  const ownLots = new Set(room.game.ownedLots[player.id] || []);
  chainLots.forEach((lotId) => {
    ownLots.add(lotId);
    const prev = room.game.placedShops[lotId];
    if (prev) {
      room.game.shopDeck.push({
        id: prev.id,
        name: prev.name,
        mark: prev.mark,
        image: prev.image,
        size: prev.size,
        cardId: `${prev.id}-returned-${lotId}`,
      });
    }
    room.game.placedShops[lotId] = {
      id: teaShop.id,
      name: teaShop.name,
      mark: teaShop.mark,
      image: teaShop.image,
      size: teaShop.size,
      ownerId: player.id,
      ownerName: player.name,
    };
  });
  room.game.ownedLots[player.id] = [...ownLots].sort((a, b) => a - b);
  refreshBuildingDeck(room);
  updatePlayerStats(room);
  addGameEvent(room, `测试布置：${player.name} 在 6、7、8 号地连成 3/3 茶馆。`, "shop");
  return null;
}

export function buildShowcaseBoard(room, playerId) {
  if (!room?.game) return "游戏尚未开始。";
  if (room.game.phase === "building-draft" || room.game.phase === "building-reveal") {
    const err = dealShopDraftsNow(room);
    if (err) return err;
  }
  if (room.game.phase !== "shop-draft") return "请先进入开店阶段再加载样板局。";

  const p0 = room.players.find((item) => item.id === playerId) || room.players[0];
  const p1 = room.players.find((item) => item.id !== p0.id) || p0;
  const p2 = room.players.filter((item) => item.id !== p0.id)[1] || p1;
  const p3 = room.players.filter((item) => item.id !== p0.id)[2] || p2;

  const placements = [
    { owner: p0, shopId: "tea", lots: [2] },
    { owner: p0, shopId: "dimsum", lots: [19, 20, 21] },
    { owner: p2, shopId: "florist", lots: [60, 62, 64, 65] },
    { owner: p3, shopId: "restaurant", lots: [73, 74, 77, 78, 81, 82] },
  ];
  const extraEmptyLots = [
    { owner: p0, lots: [3, 8, 24, 27, 39, 42, 43, 44] },
    { owner: p1, lots: [31, 33, 36, 55] },
    { owner: p2, lots: [10, 19, 54, 66] },
    { owner: p3, lots: [11, 45] },
  ];

  const claimLot = (owner, lotId) => {
    room.players.forEach((pl) => {
      room.game.ownedLots[pl.id] = (room.game.ownedLots[pl.id] || []).filter((id) => id !== lotId);
    });
    const prev = room.game.placedShops[lotId];
    if (prev) {
      room.game.shopDeck.push({
        id: prev.id,
        name: prev.name,
        mark: prev.mark,
        image: prev.image,
        size: prev.size,
        cardId: `${prev.id}-ret-${lotId}`,
      });
      delete room.game.placedShops[lotId];
    }
    const set = new Set(room.game.ownedLots[owner.id] || []);
    set.add(lotId);
    room.game.ownedLots[owner.id] = [...set].sort((a, b) => a - b);
  };

  extraEmptyLots.forEach(({ owner, lots }) => {
    lots.forEach((lotId) => claimLot(owner, lotId));
  });

  for (const { owner, shopId, lots } of placements) {
    const shopInfo = SHOP_BY_ID[shopId];
    const cards = consumeShopCardsForTest(room, owner.id, shopId, lots.length);
    if (cards.length < lots.length) continue;
    lots.forEach((lotId) => {
      claimLot(owner, lotId);
      room.game.placedShops[lotId] = {
        id: shopInfo.id,
        name: shopInfo.name,
        mark: shopInfo.mark,
        image: shopInfo.image,
        size: shopInfo.size,
        ownerId: owner.id,
        ownerName: owner.name,
      };
    });
  }

  refreshBuildingDeck(room);
  updatePlayerStats(room);
  addGameEvent(room, "测试布置：已生成微缩商业街多连片样板局。", "shop");
  return null;
}

function pushAudit(list, ok, text, detail = "") {
  list.push({ ok: Boolean(ok), text, detail });
}

export function auditRoom(room) {
  const checks = [];
  const game = room?.game;
  if (!room || !game) {
    return { ok: false, summary: "请先开始游戏后再跑规则自检。", checks: [] };
  }

  const buildingRule = BUILDING_CARD_RULES[room.playerCount]?.[game.round - 1];
  const shopRule = SHOP_TILE_RULES[room.playerCount]?.[game.round - 1];
  pushAudit(checks, [3, 4].includes(room.playerCount), `本局人数规则有效（${room.playerCount}人局）`);
  pushAudit(checks, game.round >= 1 && game.round <= MAX_ROUNDS, `轮次范围正确（第${game.round}/${MAX_ROUNDS}轮）`);
  pushAudit(
    checks,
    Boolean(buildingRule && game.buildingDealCount === buildingRule.deal && game.buildingKeepCount === buildingRule.keep),
    `地块发放规则正确（发${buildingRule?.deal}留${buildingRule?.keep}）`,
  );
  pushAudit(checks, game.shopTileDrawCount === shopRule, `商铺发放规则正确（每人${shopRule}张）`);

  const allOwned = [];
  const ownedSet = new Set();
  let duplicateLot = null;
  room.players.forEach((player) => {
    (game.ownedLots[player.id] || []).forEach((lotId) => {
      allOwned.push(lotId);
      if (ownedSet.has(lotId)) duplicateLot = lotId;
      ownedSet.add(lotId);
    });
  });
  pushAudit(
    checks,
    duplicateLot === null,
    `已拥有地块无重复归属（共${allOwned.length}块）`,
    duplicateLot ? `地块 ${duplicateLot} 重复归属` : "",
  );

  const deckOverlap = (game.buildingDeck || []).filter((id) => ownedSet.has(id));
  pushAudit(checks, deckOverlap.length === 0, "未发出地块牌堆与已拥有地块无冲突");

  const expectedShopTotal = SHOP_TYPES.reduce((total, shop) => total + shop.size + 3, 0);
  const handTotal = room.players.reduce((t, p) => t + (game.shopDrafts[p.id] || []).length, 0);
  const placedCount = Object.keys(game.placedShops || {}).length;
  const shopTotal = (game.shopDeck || []).length + handTotal + placedCount;
  pushAudit(
    checks,
    shopTotal === expectedShopTotal,
    `商铺总张数守恒（${shopTotal}/${expectedShopTotal}）`,
    `牌堆 ${(game.shopDeck || []).length} + 手牌 ${handTotal} + 地图 ${placedCount}`,
  );

  const invalidPlaced = Object.entries(game.placedShops || {}).filter(([lotId, shop]) => {
    const ownerLots = game.ownedLots[shop.ownerId] || [];
    return !ownerLots.includes(Number(lotId));
  });
  pushAudit(checks, invalidPlaced.length === 0, `地图商铺均落在拥有者地块上（${placedCount}家）`);

  const rows = calculateIncomeRows(game.placedShops);
  const rowLotTotal = rows.reduce((t, r) => t + r.lotIds.length, 0);
  pushAudit(checks, rowLotTotal === placedCount, `连片收入拆组覆盖全部地图商铺（${rowLotTotal}/${placedCount}）`);

  if (game.phase === "final") {
    const scores = getFinalScores(room);
    const sorted = scores.every((item, i) => i === 0 || scores[i - 1].cash >= item.cash);
    pushAudit(checks, scores.length === room.players.length && sorted, "最终结算按现金正确排序");
  }

  const failed = checks.filter((item) => !item.ok).length;
  return {
    ok: failed === 0,
    summary: failed ? `${failed} 项异常 / ${checks.length} 项检查` : `全部通过 ${checks.length}/${checks.length}`,
    checks,
  };
}

function makeSimRoom(playerCount) {
  const players = Array.from({ length: playerCount }, (_, index) => ({
    id: `sim-p${index + 1}`,
    name: `测试${index + 1}`,
    color: PLAYER_COLORS[index],
    cash: INITIAL_CASH,
    stats: "0 地块 · 0 商铺",
    connected: true,
    isBot: true,
  }));
  const room = {
    code: `SIM${playerCount}`,
    playerCount,
    maxPlayers: 4,
    hostId: players[0].id,
    phase: "playing",
    players,
    game: null,
  };
  room.game = createGame(room);
  return room;
}

export function runSimulatedGameAudit(playerCount) {
  const room = makeSimRoom(playerCount);
  const report = { playerCount, ok: true, checks: [] };

  const assertAudit = (label) => {
    const audit = auditRoom(room);
    const bad = audit.checks.find((c) => !c.ok);
    pushAudit(report.checks, audit.ok, label, bad ? `${bad.text} ${bad.detail}` : audit.summary);
    if (!audit.ok) report.ok = false;
  };

  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    assertAudit(`第${round}轮-发地块后自检`);
    autoKeepBuildingDrafts(room);
    dealShopDraftsNow(room);
    assertAudit(`第${round}轮-发商铺后自检`);

    if (round === 1) {
      const p1 = room.players[0];
      const p2 = room.players[1];
      const p1Lot = room.game.ownedLots[p1.id][0];
      const p2Lot = room.game.ownedLots[p2.id][0];
      const p1Shop = room.game.shopDrafts[p1.id][0];
      const p2Shop = room.game.shopDrafts[p2.id][0];
      const tradeError = applyTrade(room, {
        fromId: p1.id,
        toId: p2.id,
        offer: { lots: [p1Lot], shops: { [p1Shop.id]: 1 }, cash: 2 },
        request: { lots: [p2Lot], shops: { [p2Shop.id]: 1 }, cash: 1 },
      });
      pushAudit(
        report.checks,
        !tradeError && p1.cash === 4 && p2.cash === 6,
        "第1轮-双边交易（地块+商铺+现金）",
        tradeError || `现金 ${p1.cash}万/${p2.cash}万`,
      );
      if (tradeError) report.ok = false;
    }

    if (round === 2) {
      const chainErr = placeTestChain(room, room.players[0].id);
      const rows = calculateIncomeRows(room.game.placedShops);
      const teaComplete = rows.find((r) => r.shopId === "tea" && r.complete && r.income === 5);
      pushAudit(report.checks, !chainErr && Boolean(teaComplete), "第2轮-3连茶馆满级收益验证（+5万）");
      if (chainErr || !teaComplete) report.ok = false;
    }

    room.players.forEach((player) => {
      const owned = room.game.ownedLots[player.id] || [];
      const hand = room.game.shopDrafts[player.id] || [];
      const emptyLot = owned.find((id) => !room.game.placedShops[id]);
      if (emptyLot && hand.length) {
        const shop = hand.shift();
        room.game.placedShops[emptyLot] = {
          id: shop.id,
          name: shop.name,
          mark: shop.mark,
          image: shop.image,
          size: shop.size,
          ownerId: player.id,
          ownerName: player.name,
        };
      }
    });
    updatePlayerStats(room);

    settleShopDraftNow(room);
    assertAudit(`第${round}轮-收入结算后自检`);
    advanceIncomeNow(room);
  }

  assertAudit("第6轮结束-最终结算自检");
  pushAudit(report.checks, room.game.phase === "final", "最终阶段为 final");
  if (room.game.phase !== "final") report.ok = false;

  // Quick sanity check on adjacency helper
  pushAudit(report.checks, getNeighborIds(7).join(",") === "3,6,8,11", "地块7四向邻接校验（3,6,8,11）");
  return report;
}

export function runFullFlowAudit() {
  const reports = [3, 4].map((count) => runSimulatedGameAudit(count));
  const totalChecks = reports.reduce((sum, r) => sum + r.checks.length, 0);
  const failedChecks = reports.reduce((sum, r) => sum + r.checks.filter((c) => !c.ok).length, 0);
  return {
    ok: failedChecks === 0,
    reports,
    summary: failedChecks
      ? `${failedChecks} 项异常 / ${totalChecks} 项检查`
      : `3/4人局完整流程通过 ${totalChecks}/${totalChecks}`,
  };
}
