import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { INITIAL_CASH, PLAYER_AVATARS, PLAYER_COLORS, PLAYER_PALETTE, SHOP_BY_ID, SHOP_TYPES } from "../shared/constants.js";
import { calculateIncomeRows, getNeighborIds, partitionShopComponent } from "../shared/rules.js";
import {
  chooseBotBuildingDraft,
  chooseNextBotShopMove,
  evaluateBotTrade,
  findBestBotToBotTrade,
  proposeBotTrade,
} from "../server/aiEngine.js";
import { applyTrade, validateTrade } from "../server/tradeEngine.js";

test("AI 掌柜选地、连片开店与交易估值", () => {
  const botId = "bot-1";
  const room = {
    players: [{ id: "human", cash: INITIAL_CASH }, { id: botId, cash: INITIAL_CASH }],
    game: {
      buildingDrafts: { [botId]: [1, 2, 3, 4, 5] },
      buildingKeepCount: 2,
      ownedLots: { [botId]: [1, 6, 7], human: [20] },
      placedShops: {
        6: { ...SHOP_BY_ID.tea, ownerId: botId },
        7: { ...SHOP_BY_ID.tea, ownerId: botId },
      },
      shopDrafts: { [botId]: [SHOP_BY_ID.tea, SHOP_BY_ID.photo], human: [] },
    },
  };
  const selected = chooseBotBuildingDraft(room, botId);
  assert.equal(selected.length, 2);
  assert.ok(selected.every((id) => room.game.buildingDrafts[botId].includes(id)));
  assert.ok(selected.includes(3), "AI 应优先选择紧邻已有地块的 3 号地");

  room.game.ownedLots[botId].push(8, 9);
  const move = chooseNextBotShopMove(room, botId);
  assert.deepEqual(move, { lotId: 8, shopId: "tea" });

  const fair = evaluateBotTrade(room, {
    fromId: "human", toId: botId,
    offer: { lots: [], shops: {}, cash: 4 },
    request: { lots: [9], shops: {}, cash: 0 },
  });
  assert.equal(fair.accept, true);
  const cheap = evaluateBotTrade(room, {
    fromId: "human", toId: botId,
    offer: { lots: [], shops: {}, cash: 0 },
    request: { lots: [9], shops: {}, cash: 0 },
  });
  assert.equal(cheap.accept, false);
  assert.match(cheap.reason, /你再加 3 万/);
  assert.deepEqual(cheap.counterTrade, {
    offer: { lots: [9], shops: {}, cash: 0 },
    request: { lots: [], shops: {}, cash: 3 },
  });

  room.players[0].cash = 0;
  const cashCounter = evaluateBotTrade(room, {
    fromId: "human", toId: botId,
    offer: { lots: [20], shops: {}, cash: 0 },
    request: { lots: [], shops: {}, cash: 5 },
  });
  assert.match(cashCounter.reason, /我少出 2 万/);
  assert.equal(cashCounter.counterTrade.offer.cash, 3);
  assert.deepEqual(cashCounter.counterTrade.request.lots, [20]);

  const unaffordable = evaluateBotTrade(room, {
    fromId: "human", toId: botId,
    offer: { lots: [], shops: {}, cash: 0 },
    request: { lots: [9], shops: {}, cash: 0 },
  });
  assert.equal(unaffordable.counterTrade, undefined);
  assert.match(unaffordable.reason, /差距太大/);

  const lowball = evaluateBotTrade(room, {
    fromId: "human", toId: botId,
    offer: { lots: [], shops: {}, cash: 0 },
    request: { lots: [1, 6, 7, 8, 9], shops: {}, cash: 0 },
  });
  assert.equal(lowball.counterTrade, undefined);
  assert.match(lowball.reason, /差距太大/);
});

test("8 款头像和 8 种代表色具有唯一且完整的配置", () => {
  const colors = ["red", "blue", "cyan", "gold", "purple", "orange", "magenta", "teal"];
  assert.deepEqual(PLAYER_COLORS, colors);
  assert.equal(PLAYER_AVATARS.length, 8);
  assert.equal(new Set(colors.map((color) => PLAYER_PALETTE[color].hex)).size, 8);
  for (const [index, color] of colors.entries()) {
    const avatar = PLAYER_AVATARS[index];
    assert.equal(avatar.id, `a${index + 1}`);
    assert.equal(avatar.portrait, `/assets/ac_v1/avatars/${avatar.id}.webp`);
    assert.equal(PLAYER_PALETTE[color].portrait, avatar.portrait);
    for (const key of ["label", "hex", "soft", "border", "text"]) assert.ok(PLAYER_PALETTE[color][key]);
  }
});

function isConnectedGroup(lotIds) {
  if (lotIds.length <= 1) return true;
  const set = new Set(lotIds);
  const seen = new Set([lotIds[0]]);
  const queue = [lotIds[0]];
  while (queue.length) {
    const cur = queue.shift();
    for (const nid of getNeighborIds(cur)) {
      if (set.has(nid) && !seen.has(nid)) {
        seen.add(nid);
        queue.push(nid);
      }
    }
  }
  return seen.size === set.size;
}

test("商铺满级上限严格按 3/4/5/6 档执行，超限自动拆分为连通独立分店", () => {
  // Classic Chinatown: 3 shop types per max-size tier (3, 4, 5, 6)
  for (const tier of [3, 4, 5, 6]) {
    assert.equal(SHOP_TYPES.filter((s) => s.size === tier).length, 3, `size ${tier} must have 3 industries`);
  }

  const makePlaced = (shopId, lots) => Object.fromEntries(
    lots.map((lotId) => [lotId, { ...SHOP_BY_ID[shopId], ownerId: "p1", ownerName: "陈志明" }]),
  );

  // 4 adjacent Tea Houses (max 3) -> 3/3 complete (5万) + 1/3 separate (1万) = 6万, NOT 4-tile
  const tea4 = calculateIncomeRows(makePlaced("tea", [6, 7, 8, 9]));
  assert.deepEqual(tea4.map((r) => [r.size, r.maxSize, r.complete, r.income]), [
    [3, 3, true, 5],
    [1, 3, false, 1],
  ]);
  assert.ok(tea4.every((r) => isConnectedGroup(r.lotIds)));

  // Irregular L/T shape [2, 4, 7, 8] (max 3) must keep each split business physically contiguous
  const teaIrregular = partitionShopComponent([2, 4, 7, 8], 3);
  assert.deepEqual(teaIrregular.map((c) => c.length), [3, 1]);
  assert.ok(teaIrregular.every(isConnectedGroup));

  // 6 adjacent Tea Houses in 2x3 block -> TWO 3/3 complete Tea Houses (5万 + 5万 = 10万), NEVER 6-连
  const tea6 = calculateIncomeRows(makePlaced("tea", [16, 17, 18, 19, 20, 21]));
  assert.deepEqual(tea6.map((r) => [r.size, r.maxSize, r.complete, r.income]), [
    [3, 3, true, 5],
    [3, 3, true, 5],
  ]);
  assert.ok(tea6.every((r) => isConnectedGroup(r.lotIds)));

  // 5 adjacent Florists (max 4) -> 4/4 (8万) + 1/4 (1万) = 9万, NEVER 5-连
  const florist5 = calculateIncomeRows(makePlaced("florist", [43, 44, 45, 46, 47]));
  assert.deepEqual(florist5.map((r) => [r.size, r.maxSize, r.complete, r.income]), [
    [4, 4, true, 8],
    [1, 4, false, 1],
  ]);
  assert.ok(florist5.every((r) => isConnectedGroup(r.lotIds)));

  // 6 adjacent Dim Sum (max 5) -> 5/5 (11万) + 1/5 (1万) = 12万, NEVER 6-连
  const dimsum6 = calculateIncomeRows(makePlaced("dimsum", [71, 72, 73, 74, 75, 76]));
  assert.deepEqual(dimsum6.map((r) => [r.size, r.maxSize, r.complete, r.income]), [
    [5, 5, true, 11],
    [1, 5, false, 1],
  ]);
  assert.ok(dimsum6.every((r) => isConnectedGroup(r.lotIds)));

  // 6 adjacent Restaurants (max 6) -> ONE 6/6 complete business (14万)
  const rest6 = calculateIncomeRows(makePlaced("restaurant", [71, 72, 73, 74, 75, 76]));
  assert.deepEqual(rest6.map((r) => [r.size, r.maxSize, r.complete, r.income]), [
    [6, 6, true, 14],
  ]);
});

test("AI 不会把第 4 格茶馆硬贴在已满 3/3 的茶馆旁而忽略未满级连片", () => {
  const botId = "bot-1";
  const room = {
    players: [{ id: botId, cash: INITIAL_CASH }],
    game: {
      ownedLots: { [botId]: [6, 7, 8, 9, 10, 11] },
      placedShops: {
        6: { ...SHOP_BY_ID.tea, ownerId: botId },
        7: { ...SHOP_BY_ID.tea, ownerId: botId },
        8: { ...SHOP_BY_ID.tea, ownerId: botId },
        10: { ...SHOP_BY_ID.florist, ownerId: botId },
      },
      shopDrafts: { [botId]: [SHOP_BY_ID.tea, SHOP_BY_ID.florist] },
    },
  };
  const move = chooseNextBotShopMove(room, botId);
  assert.deepEqual(move, { lotId: 11, shopId: "florist" });
});

function botRoom({ round = 1, lots = [], otherLots = [], hand = [], otherHand = [], cash = 60, otherCash = 30 } = {}) {
  return {
    aiDifficulty: "sharp",
    players: [
      { id: "bot", name: "掌柜", isBot: true, cash },
      { id: "other", name: "邻居", isBot: true, cash: otherCash },
    ],
    game: {
      phase: "shop-draft", round,
      ownedLots: { bot: lots, other: otherLots },
      placedShops: {},
      shopDrafts: { bot: hand.map((id) => SHOP_BY_ID[id]), other: otherHand.map((id) => SHOP_BY_ID[id]) },
    },
  };
}

function playStrategicYear(room) {
  const moves = [];
  for (let move; (move = chooseNextBotShopMove(room, "bot", { strategic: true }));) {
    const { lotId, shopId } = move;
    const hand = room.game.shopDrafts.bot;
    const index = hand.findIndex((card) => card.id === shopId);
    assert.ok(index >= 0);
    assert.equal(room.game.placedShops[lotId], undefined);
    room.game.placedShops[lotId] = { ...hand.splice(index, 1)[0], ownerId: "bot" };
    moves.push(move);
  }
  return moves;
}

test("AI 首年保留孤地、双地和筹不齐的稀缺牌", () => {
  for (const lots of [[1, 16, 43], [6, 7], [6, 7, 8]]) {
    const room = botRoom({ lots, hand: ["restaurant", "restaurant", "restaurant", "florist", "florist"] });
    assert.deepEqual(playStrategicYear(room), []);
    assert.equal(room.game.shopDrafts.bot.length, 5);
  }
});

test("首年满级立即开店，并能锚定足够大的空地集群或续建已有连锁", () => {
  const tea = botRoom({ lots: [6, 7, 8], hand: ["tea", "tea", "tea"] });
  assert.ok(chooseNextBotShopMove(tea, "bot", { onlyComplete: true }));
  assert.equal(playStrategicYear(tea).length, 3);
  assert.equal(calculateIncomeRows(tea.game.placedShops)[0].income, 5);

  const florist = botRoom({ lots: [6, 7, 8], hand: ["florist", "florist", "florist"] });
  assert.equal(chooseNextBotShopMove(florist, "bot", { onlyComplete: true }), null);
  assert.equal(playStrategicYear(florist).length, 3);
  assert.equal(calculateIncomeRows(florist.game.placedShops)[0].size, 3);

  const extension = botRoom({ lots: [6, 7, 8], hand: ["florist"] });
  extension.game.placedShops = Object.fromEntries([6, 7].map((lot) => [lot, { ...SHOP_BY_ID.florist, ownerId: "bot" }]));
  assert.deepEqual(playStrategicYear(extension), [{ lotId: 8, shopId: "florist" }]);

  const gap = botRoom({ lots: [6, 7, 8, 9, 5], hand: ["florist", "florist"] });
  gap.game.placedShops = Object.fromEntries([6, 5].map((lot) => [lot, { ...SHOP_BY_ID.florist, ownerId: "bot" }]));
  assert.equal(chooseNextBotShopMove(gap, "bot", { onlyComplete: true }), null);
});

test("第三年起仅用低档孤牌填死角，第五年开始接受匹配的双地", () => {
  const deadEnd = botRoom({ round: 2, lots: [1, 16], otherLots: [2, 3], hand: ["tea", "restaurant"] });
  deadEnd.game.placedShops = Object.fromEntries([2, 3].map((lot) => [lot, { ...SHOP_BY_ID.photo, ownerId: "other" }]));
  assert.deepEqual(playStrategicYear(deadEnd), []);
  deadEnd.game.round = 3;
  assert.deepEqual(playStrategicYear(deadEnd), [{ lotId: 1, shopId: "tea" }]);

  const pair = botRoom({ round: 5, lots: [6, 7, 16], hand: ["florist", "florist", "tea"] });
  assert.deepEqual(playStrategicYear(pair).map(({ shopId }) => shopId), ["florist", "florist"]);
  assert.deepEqual(pair.game.shopDrafts.bot, [SHOP_BY_ID.tea]);
});

test("第六年优先把不同连锁配到合适的地，并将孤地变现", () => {
  const room = botRoom({
    round: 6,
    lots: [6, 7, 8, 16, 17, 19, 20, 38],
    hand: ["tea", "tea", "tea", "florist", "florist", "florist", "florist", "photo"],
  });
  assert.equal(playStrategicYear(room).length, 8);
  assert.equal(room.game.shopDrafts.bot.length, 0);
  assert.deepEqual(calculateIncomeRows(room.game.placedShops).map(({ income }) => income), [5, 8, 1]);
});

test("AI 愿意重金收缺牌和五连桥地，现金不足时会用闲地加价", () => {
  const close = botRoom({ lots: [16, 17, 19, 20], hand: ["florist", "florist", "florist"], otherHand: ["florist"] });
  const cardDeal = proposeBotTrade(close, "bot", "other");
  assert.deepEqual(cardDeal.trade.request.shops, { florist: 1 });
  assert.ok(cardDeal.trade.offer.cash >= 5);
  assert.match(cardDeal.reason, /^.{15,26}$/u);
  assert.equal(validateTrade(close, { fromId: "bot", toId: "other", ...cardDeal.trade }), null);

  const bridge = botRoom({ lots: [6, 10, 8, 9, 38], otherLots: [7], hand: Array(5).fill("dimsum") });
  const landDeal = proposeBotTrade(bridge, "bot", "other");
  assert.deepEqual(landDeal.trade.request.lots, [7]);
  assert.ok(landDeal.trade.offer.cash >= 15);
  bridge.game.round = 6;
  assert.ok(proposeBotTrade(bridge, "bot", "other").trade.offer.cash < landDeal.trade.offer.cash);

  const constrained = botRoom({
    round: 3, lots: [6, 10, 8, 9, 38], otherLots: [7, 3], hand: Array(5).fill("dimsum"), cash: 3, otherCash: 0,
  });
  const packageDeal = proposeBotTrade(constrained, "bot", "other");
  assert.deepEqual(packageDeal.trade.request.lots, [7]);
  assert.deepEqual(packageDeal.trade.offer.lots, [38]);
  assert.ok(packageDeal.trade.offer.cash > 0 && packageDeal.trade.offer.cash <= 3);
  assert.match(packageDeal.reason, /^.{15,26}$/u);
  assert.equal(validateTrade(constrained, { fromId: "bot", toId: "other", ...packageDeal.trade }), null);
});

test("AI 自动成交必须能让双方获利，并会保留待处理报价里的牌", () => {
  const room = botRoom({
    lots: [1, 2, 3, 4], otherLots: [16, 17, 19, 20],
    hand: ["florist", "florist", "florist", "tea"], otherHand: ["tea", "tea", "florist"], cash: 0, otherCash: 0,
  });
  const trade = findBestBotToBotTrade(room);
  assert.ok(trade);
  assert.equal(validateTrade(room, trade), null);
  assert.deepEqual(trade.offer.shops, { tea: 1 });
  assert.deepEqual(trade.request.shops, { florist: 1 });
  assert.equal(evaluateBotTrade(room, trade).accept, true);
  assert.equal(evaluateBotTrade(room, {
    fromId: trade.toId, toId: trade.fromId, offer: trade.request, request: trade.offer,
  }).accept, true);

  room.game.pendingTrades = { T1: { ...trade, round: 1 } };
  assert.equal(findBestBotToBotTrade(room), null);
  room.game.pendingTrades = {};
  assert.equal(applyTrade(room, trade), null);
  assert.equal(findBestBotToBotTrade(room), null);
  assert.ok(chooseNextBotShopMove(room, "bot", { onlyComplete: true }));
  assert.ok(chooseNextBotShopMove(room, "other", { onlyComplete: true }));

  const noSynergy = botRoom({ lots: [1], otherLots: [16], hand: ["tea"], otherHand: ["tea"] });
  assert.equal(proposeBotTrade(noSynergy, "bot", "other"), null);
  assert.equal(findBestBotToBotTrade(noSynergy), null);
});

test("AI 能通过降低出价还价超过十二万的交易", () => {
  const room = botRoom({ otherLots: [38], otherCash: 0 });
  const decision = evaluateBotTrade(room, {
    fromId: "other", toId: "bot",
    offer: { lots: [38], shops: {}, cash: 0 },
    request: { lots: [], shops: {}, cash: 25 },
  });
  assert.equal(decision.accept, false);
  assert.equal(decision.counterTrade.offer.cash, 3);
  assert.match(decision.reason, /我少出 22 万/);
});

test("AI 用对方缺的牌换桥地，也会买下同类在营店铺补齐满级", () => {
  const constrained = botRoom({
    lots: [6, 10, 8, 9], otherLots: [7, 43, 44, 47, 48],
    hand: [...Array(5).fill("dimsum"), "florist"], otherHand: Array(3).fill("florist"), cash: 0, otherCash: 0,
  });
  const offer = proposeBotTrade(constrained, "bot", "other");
  assert.deepEqual(offer.trade.offer.shops, { florist: 1 });
  assert.deepEqual(offer.trade.request.lots, [7]);
  assert.match(offer.reason, /^.{15,26}$/u);
  assert.equal(validateTrade(constrained, { fromId: "bot", toId: "other", ...offer.trade }), null);

  const operating = botRoom({ lots: [6, 7], otherLots: [8] });
  operating.game.placedShops = Object.fromEntries([6, 7, 8].map((lot) => [
    lot, { ...SHOP_BY_ID.tea, ownerId: lot === 8 ? "other" : "bot" },
  ]));
  const purchase = findBestBotToBotTrade(operating);
  assert.equal(purchase.fromId, "bot");
  assert.deepEqual(purchase.request.lots, [8]);
  assert.ok(purchase.offer.cash > 9);
  assert.match(purchase.reason, /^.{15,26}$/u);
  assert.equal(applyTrade(operating, purchase), null);
  assert.deepEqual(calculateIncomeRows(operating.game.placedShops).map(({ complete, income }) => [complete, income]),
    [[true, 5]]);
});

test("全套美术与音频资产均真实落盘且非空（防 404 回归）", () => {
  const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
  const assertAssetExists = (assetUrl) => {
    assert.ok(typeof assetUrl === "string" && assetUrl.startsWith("/"), `非法资源路径: ${assetUrl}`);
    const filePath = path.join(publicDir, assetUrl.slice(1));
    assert.ok(fs.existsSync(filePath), `缺少静态资源: ${assetUrl}`);
    assert.ok(fs.statSync(filePath).size > 0, `静态资源为空文件: ${assetUrl}`);
  };

  for (const shop of SHOP_TYPES) {
    assertAssetExists(shop.image);
    assertAssetExists(shop.landmark);
  }
  const bigShopLandmarks = SHOP_TYPES.filter((s) => s.size >= 4).map((s) => s.landmark);
  assert.equal(new Set(bigShopLandmarks).size, 9, "9 个 4–6 格行业必须各自拥有独立进化地标");

  for (const avatar of PLAYER_AVATARS) {
    assertAssetExists(avatar.portrait);
  }

  for (const coreAsset of [
    "/assets/ac_v1/board_base_v5.webp",
    "/assets/ac_v1/board_base_v4.webp",
    "/assets/ac_v1/island_bg.webp",
    "/assets/ac_v1/ui/cover_keyart.webp",
    "/assets/ac_v1/ui/title_logo.webp",
    "/assets/ac_v1/ui/lobby_courtyard_bg.webp",
    "/assets/ac_v1/props/panda_host.webp",
    "/assets/ac_v1/props/crown_badge.webp",
    "/assets/audio/bgm_chinatown.mp3",
  ]) {
    assertAssetExists(coreAsset);
  }
});
