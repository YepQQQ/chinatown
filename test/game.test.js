import { once } from "node:events";
import test from "node:test";
import os from "node:os";
import assert from "node:assert/strict";
import { DISTRICTS, LOTS, LOTS_BY_ID, SHOP_TYPES } from "../shared/constants.js";
import {
  calculateIncomeRows,
  getNeighborIds,
  getShopNeighborLinks,
  splitBusinessSizes,
} from "../shared/rules.js";
import { RoomStore, publicRoom } from "../server/roomStore.js";
import {
  COUNTER_DRAFT_TTL_MS,
  advanceToNextRound,
  confirmShopPlacementForPlayer,
  cancelShopPlacementConfirmForPlayer,
  executeTrade,
  personalGameState,
  undoPlaceShop,
  confirmBuildingDraftForPlayer,
  dealShopTilesForRound,
  placeShopTileForPlayer,
  startGameInRoom,
} from "../server/gameEngine.js";
import { applyTrade, createTradeRecord, validateTrade } from "../server/tradeEngine.js";
import { runFullFlowAudit } from "../server/debugAudit.js";

test("85 lots and 6 districts have exact counts and symmetric orthogonal adjacency", () => {
  assert.equal(DISTRICTS.length, 6);
  assert.equal(LOTS.length, 85);
  assert.equal(LOTS_BY_ID.size, 85);

  for (let id = 1; id <= 85; id += 1) {
    assert.ok(LOTS_BY_ID.has(id), `Lot ${id} must exist`);
    const lot = LOTS_BY_ID.get(id);
    const neighbors = getNeighborIds(id);
    assert.ok(neighbors.length >= 1 && neighbors.length <= 4, `Lot ${id} neighbor count`);
    for (const nid of neighbors) {
      const other = LOTS_BY_ID.get(nid);
      assert.equal(other.districtId, lot.districtId, `Lot ${id} and ${nid} must share district`);
      assert.ok(getNeighborIds(nid).includes(id), `Adjacency ${id}<->${nid} must be symmetric`);
    }
  }

  // Spot check tricky irregular boundary lots from classic Chinatown map
  assert.deepEqual(getNeighborIds(1), [2, 3]);
  assert.deepEqual(getNeighborIds(5), [4, 9]);
  assert.deepEqual(getNeighborIds(15), [12, 14]);
  assert.deepEqual(getNeighborIds(21), [18, 20]);
  assert.deepEqual(getNeighborIds(36), [33, 35, 38]);
  assert.deepEqual(getNeighborIds(55), [53, 56, 57]);
  assert.deepEqual(getNeighborIds(69), [67, 70]);
  assert.deepEqual(getNeighborIds(85), [81, 84]);
});

test("3-player and 4-player full 6-round simulation audit passes 100%", () => {
  const result = runFullFlowAudit();
  assert.equal(result.ok, true, result.summary);
  assert.equal(result.reports.length, 2);
});

test("shop chain splitting, income calculation, and directional connectors", () => {
  assert.deepEqual(splitBusinessSizes(7, 3), [3, 3, 1]);
  const placed = {
    6: { id: "tea", name: "茶馆", size: 3, ownerId: "p1", ownerName: "陈志明" },
    7: { id: "tea", name: "茶馆", size: 3, ownerId: "p1", ownerName: "陈志明" },
    8: { id: "tea", name: "茶馆", size: 3, ownerId: "p1", ownerName: "陈志明" },
  };
  const rows = calculateIncomeRows(placed);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].complete, true);
  assert.equal(rows[0].income, 5);
  assert.deepEqual(getShopNeighborLinks(placed, 7), {
    top: false,
    right: true,
    bottom: false,
    left: true,
  });
});

test("trade validation enforces cash sufficiency and atomic transfer", () => {
  const store = new RoomStore();
  const { room, player: p1 } = store.createRoom({ nickname: "陈志明", socketId: "s1" });
  const { player: p2 } = store.joinRoom({ code: room.code, nickname: "林美莲", socketId: "s2" });
  const { player: p3 } = store.joinRoom({ code: room.code, nickname: "黄国强", socketId: "s3" });
  assert.equal(startGameInRoom(room), null);

  // Confirm drafts for all 3 players
  for (const p of [p1, p2, p3]) {
    const keep = room.game.buildingDrafts[p.id].slice(0, room.game.buildingKeepCount);
    const res = confirmBuildingDraftForPlayer(room, p.id, keep);
    assert.equal(res.error, null);
  }
  dealShopTilesForRound(room);

  // Reject trade when cash exceeds player's balance (initial cash = 5)
  const overBudget = validateTrade(room, {
    fromId: p1.id,
    toId: p2.id,
    offer: { lots: [], shops: {}, cash: 10 },
    request: { lots: [room.game.ownedLots[p2.id][0]], shops: {}, cash: 0 },
  });
  assert.match(overBudget, /现金不足/);

  // Accept valid trade
  const p1Lot = room.game.ownedLots[p1.id][0];
  const p2Lot = room.game.ownedLots[p2.id][0];
  const p1Shop = room.game.shopDrafts[p1.id][0];
  const err = applyTrade(room, {
    fromId: p1.id,
    toId: p2.id,
    offer: { lots: [p1Lot], shops: { [p1Shop.id]: 1 }, cash: 3 },
    request: { lots: [p2Lot], shops: {}, cash: 1 },
  });
  assert.equal(err, null);
  assert.equal(p1.cash, 3);
  assert.equal(p2.cash, 7);
  assert.ok(room.game.ownedLots[p1.id].includes(p2Lot));
  assert.ok(room.game.ownedLots[p2.id].includes(p1Lot));
});

test("stable playerId + reconnectToken preserves ownership on reconnect", () => {
  const store = new RoomStore();
  const { room, player: p1 } = store.createRoom({ nickname: "陈志明", socketId: "sock-old" });
  store.joinRoom({ code: room.code, nickname: "林美莲", socketId: "sock-2" });
  store.joinRoom({ code: room.code, nickname: "黄国强", socketId: "sock-3" });
  startGameInRoom(room);

  const originalId = p1.id;
  store.leaveRoom({ code: room.code, playerId: originalId, socketId: "sock-old" });
  assert.equal(p1.connected, false);

  const badResume = store.resumePlayer({
    code: room.code,
    playerId: originalId,
    token: "wrong-token",
    socketId: "sock-new",
  });
  assert.ok(badResume.error);

  const okResume = store.resumePlayer({
    code: room.code,
    playerId: originalId,
    token: p1.token,
    socketId: "sock-new",
  });
  assert.equal(okResume.error, undefined);
  assert.equal(okResume.player.id, originalId);
  assert.equal(okResume.player.socketId, "sock-new");
  assert.equal(okResume.player.connected, true);

  // Can still place shops / act with the same playerId after reconnect
  const keep = room.game.buildingDrafts[originalId].slice(0, room.game.buildingKeepCount);
  assert.equal(confirmBuildingDraftForPlayer(room, originalId, keep).error, null);
  assert.equal(SHOP_TYPES.length, 12);
});

test("HTTP static boundaries and live Socket.IO 3-player roundtrip", async () => {
  const { createAppServer } = await import("../server/index.js");
  const { io: ioClient } = await import("socket.io-client");

  const srv = createAppServer({ port: 0, host: "127.0.0.1" });
  await srv.start();
  const { port } = srv.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Verify public files & assets load, and server source is NOT exposed
    const [homeRes, assetRes, healthRes, serverLeakRes, pkgLeakRes] = await Promise.all([
      fetch(`${baseUrl}/`),
      fetch(`${baseUrl}/assets/ac/shops/tea.webp`),
      fetch(`${baseUrl}/api/health`),
      fetch(`${baseUrl}/server/index.js`),
      fetch(`${baseUrl}/package.json`),
    ]);
    assert.equal(homeRes.status, 200);
    assert.equal(assetRes.status, 200);
    assert.equal(healthRes.status, 200);
    assert.equal(serverLeakRes.status, 404, "server/index.js must not be publicly served");
    assert.equal(pkgLeakRes.status, 404, "package.json must not be publicly served");

    // Verify 3 real Socket.IO clients can create, join, start, and draft
    const connect = () => new Promise((resolve) => {
      const c = ioClient(baseUrl, { auth: { testMode: "1" }, transports: ["websocket"] });
      c.on("connect", () => resolve(c));
    });
    const ack = (client, event, payload) => new Promise((resolve) => client.emit(event, payload, resolve));

    const [c1, c2, c3] = await Promise.all([connect(), connect(), connect()]);
    try {
      const created = await ack(c1, "createRoom", { nickname: "陈志明" });
      assert.equal(created.ok, true);
      const code = created.room.code;

      const j2 = await ack(c2, "joinRoom", { nickname: "林美莲", code });
      const j3 = await ack(c3, "joinRoom", { nickname: "黄国强", code });
      assert.equal(j2.ok, true);
      assert.equal(j3.ok, true);

      const started = await ack(c1, "startGame", { code });
      assert.equal(started.ok, true);
      assert.equal(started.game.phase, "building-draft");
      assert.equal(started.game.buildingCards.length, 7);
      assert.equal(started.game.buildingKeepCount, 5);

      const toShop = await ack(c1, "debugAction", { code, action: "toShopDraft" });
      assert.equal(toShop.ok, true);
      assert.equal(toShop.game.phase, "shop-draft");
      assert.equal(toShop.game.ownLotIds.length, 5);
      assert.equal(toShop.game.shopCards.length, 6);

      const placed = await ack(c1, "placeShopTile", {
        code,
        lotId: toShop.game.ownLotIds[0],
        shopId: toShop.game.shopCards[0].id,
      });
      assert.equal(placed.ok, true);
      assert.equal(Object.keys(placed.game.placedShops).length, 1);
      assert.deepEqual(placed.game.placedThisRoundLots, [toShop.game.ownLotIds[0]]);
      const undone = await ack(c1, "undoPlaceShop", { lotId: toShop.game.ownLotIds[0] });
      assert.equal(undone.ok, true);
      assert.deepEqual(undone.game.placedThisRoundLots, []);
      assert.deepEqual(undone.game.placedShops, {});
      assert.equal(undone.game.shopCards.length, toShop.game.shopCards.length);
      assert.deepEqual(undone.game.shopCards.at(-1), toShop.game.shopCards[0]);
    } finally {
      c1.close();
      c2.close();
      c3.close();
    }
  } finally {
    await srv.stop();
  }
});

test("房主只能在等待室请离其他真人玩家并释放座位", { timeout: 10000 }, async (t) => {
  const { createAppServer } = await import("../server/index.js");
  const { io: ioClient } = await import("socket.io-client");
  const srv = createAppServer({ port: 0, host: "127.0.0.1" });
  await srv.start();
  t.after(() => srv.stop());
  const url = `http://127.0.0.1:${srv.server.address().port}`;
  const connect = async () => {
    const client = ioClient(url, { transports: ["websocket"], reconnection: false });
    t.after(() => client.close());
    await once(client, "connect");
    return client;
  };
  const ack = (client, event, payload) => client.timeout(2000).emitWithAck(event, payload);
  const [host, guest, observer, newcomer] = await Promise.all(Array.from({ length: 4 }, connect));

  const created = await ack(host, "createRoom", { nickname: "房主" });
  assert.ok(created.ok, created.error);
  const { code } = created.room;
  const joined = await ack(guest, "joinRoom", { code, nickname: "访客" });
  const stayed = await ack(observer, "joinRoom", { code, nickname: "牌友" });
  const filled = await ack(host, "addBotPlayer", { code });
  assert.ok(joined.ok && stayed.ok && filled.ok);
  assert.equal(filled.room.players.length, 4);

  const kick = (client, targetPlayerId) => ack(client, "kickPlayer", { code, targetPlayerId });
  assert.match((await kick(observer, joined.selfId)).error, /只有房主/);
  assert.match((await kick(host, created.selfId)).error, /不能请离自己/);
  assert.match((await kick(host, filled.room.players.find(({ isBot }) => isBot).id)).error, /真人玩家/);
  assert.equal((await ack(newcomer, "joinRoom", { code })).ok, false);

  const notice = once(guest, "roomKicked");
  const roomUpdate = new Promise((resolve) => {
    const onRoomState = (room) => {
      if (room.players.some(({ id }) => id === joined.selfId)) return;
      observer.off("roomState", onRoomState);
      resolve(room);
    };
    observer.on("roomState", onRoomState);
  });
  const kicked = await kick(host, joined.selfId);
  assert.ok(kicked.ok, kicked.error);
  assert.deepEqual((await notice)[0], { code, reason: "你已被房主请离该牌桌。" });
  assert.deepEqual(await roomUpdate, kicked.room);
  assert.equal(kicked.room.players.length, 3);
  assert.equal((await ack(guest, "syncRoom", { code })).ok, false);
  const oldSeat = await ack(guest, "resumeRoom", { code, playerId: joined.selfId, token: joined.token });
  assert.equal(oldSeat.ok, false);

  const replacement = await ack(newcomer, "joinRoom", { code, nickname: "新牌友" });
  assert.ok(replacement.ok, replacement.error);
  assert.equal(replacement.room.players.length, 4);
  assert.ok((await ack(host, "startGame", { code })).ok);
  assert.match((await kick(host, replacement.selfId)).error, /只能在等待室/);
  const synced = await ack(newcomer, "syncRoom", { code });
  assert.ok(synced.ok, synced.error);
  assert.equal(synced.game.phase, "building-draft");
  assert.ok(synced.room.players.some(({ id }) => id === replacement.selfId));
});

test("联机换装、AI 加座移除及真人和 AI 还价闭环", { timeout: 10000 }, async (t) => {
  const { createAppServer } = await import("../server/index.js");
  const { io: ioClient } = await import("socket.io-client");
  const srv = createAppServer({ port: 0, host: "127.0.0.1" });
  await srv.start();
  t.after(() => srv.stop());
  const url = `http://127.0.0.1:${srv.server.address().port}`;
  const clients = Array.from({ length: 2 }, () => ioClient(url, {
    auth: { testMode: "1" },
    transports: ["websocket"],
    reconnection: false,
  }));
  for (const client of clients) t.after(() => client.close());
  await Promise.all(clients.map((client) => once(client, "connect")));
  const [host, guest] = clients;
  const ack = (client, event, payload) => client.timeout(2000).emitWithAck(event, payload);
  const received = (client, event, predicate) => new Promise((resolve) => {
    function listener(message) {
      if (!predicate(message)) return;
      client.off(event, listener);
      resolve(message);
    }
    client.on(event, listener);
  });

  const created = await ack(host, "createRoom", { nickname: "婉儿", avatarId: "a8", color: "gold" });
  assert.equal(created.ok, true);
  const { code } = created.room;
  const joined = await ack(guest, "joinRoom", { code, nickname: "阿明", avatarId: "invalid", color: "gold" });
  assert.equal(joined.ok, true);
  const getPlayer = (room, id) => room.players.find((p) => p.id === id);
  assert.equal(getPlayer(joined.room, created.selfId).avatarId, "a8");
  assert.equal(getPlayer(joined.room, joined.selfId).avatarId, "a1");
  assert.equal(getPlayer(joined.room, joined.selfId).color, "red");
  assert.equal(joined.room.aiDifficulty, "standard");
  assert.match((await ack(guest, "setAiDifficulty", { difficulty: "sharp" })).error, /只有房主/);
  assert.match((await ack(host, "setAiDifficulty", { difficulty: "hard" })).error, /无效/);
  const difficultyBroadcast = received(guest, "roomState", (room) => room.aiDifficulty === "easy");
  const changedDifficulty = await ack(host, "setAiDifficulty", { difficulty: "easy" });
  assert.deepEqual(await difficultyBroadcast, changedDifficulty.room);
  await ack(host, "setAiDifficulty", { difficulty: "standard" });

  const deniedAdd = await ack(guest, "addBotPlayer", { code });
  assert.match(deniedAdd.error, /只有房主/);

  const added = await ack(host, "addBotPlayer", { code });
  assert.equal(added.ok, true);
  const bot = added.room.players.find((p) => p.isBot);
  assert.equal(bot.color, "blue");
  assert.equal(bot.avatarId, "a2");
  const locked = await ack(host, "updatePlayerProfile", { code, color: "red", avatarId: "a3" });
  assert.deepEqual(locked, { ok: false, error: "这个颜色已被其他玩家选用了。" });
  const lockedAvatar = await ack(host, "updatePlayerProfile", { code, avatarId: "a1" });
  assert.deepEqual(lockedAvatar, { ok: false, error: "这个头像已被其他玩家选用了。" });
  const broadcast = received(guest, "roomState", (room) => getPlayer(room, created.selfId)?.color === bot.color);
  const profile = await ack(host, "updatePlayerProfile", { code, color: bot.color, avatarId: bot.avatarId });
  assert.equal(profile.ok, true);
  assert.equal(getPlayer(profile.room, created.selfId).avatarId, bot.avatarId);
  assert.equal(getPlayer(profile.room, bot.id).color, "gold");
  assert.equal(getPlayer(profile.room, bot.id).avatarId, "a8");
  assert.deepEqual(await broadcast, profile.room);

  const deniedRemove = await ack(guest, "removeBotPlayer", { code, botId: bot.id });
  assert.match(deniedRemove.error, /只有房主/);
  const removalBroadcast = received(guest, "roomState", (room) => !getPlayer(room, bot.id));
  const removed = await ack(host, "removeBotPlayer", { code, botId: bot.id });
  assert.equal(removed.ok, true);
  assert.equal(removed.room.players.length, 2);
  assert.deepEqual(await removalBroadcast, removed.room);

  const filled = await ack(host, "debugAction", { code, action: "fillBots", payload: { count: 4 } });
  assert.equal(filled.ok, true);
  assert.equal(new Set(filled.room.players.map((p) => p.color)).size, 4);
  assert.equal(new Set(filled.room.players.map((p) => p.avatarId)).size, 4);
  const target = filled.room.players.find((p) => p.isBot);
  assert.equal((await ack(host, "startGame", { code })).ok, true);
  assert.match((await ack(host, "setAiDifficulty", { difficulty: "sharp" })).error, /等待室/);
  const lateProfile = await ack(host, "updatePlayerProfile", { code, color: "teal" });
  assert.match(lateProfile.error, /游戏已开始/);

  const revealed = await ack(host, "debugAction", { code, action: "toShopDraft" });
  assert.equal(revealed.ok, true);
  const room = srv.store.get(code);
  const secondBot = room.players.find(({ isBot, id }) => isBot && id !== target.id);
  const botLot = 1;
  // Use a standalone lot to exercise the basic counteroffer and settlement.
  room.game.ownedLots = {
    [created.selfId]: [11, 27, 51, 69],
    [joined.selfId]: [20, 33, 54, 72],
    [target.id]: [botLot, 16, 31, 43],
    [secondBot.id]: [24, 37, 57, 80],
  };
  const buyerCash = 10;
  getPlayer(room, created.selfId).cash = buyerCash;
  const side = (cash, lots = []) => ({ lots, shops: {}, cash });
  const incomingCounter = received(host, "tradeProposal", (proposal) => proposal.isCounter);
  const original = await ack(host, "createTradeProposal", {
    code, targetId: target.id, trade: { offer: side(0), request: side(0, [botLot]) },
  });
  assert.equal(original.autoCountered, true);
  const counter = await incomingCounter;
  assert.equal(counter.fromId, target.id);
  assert.equal(counter.toId, created.selfId);
  assert.match(counter.note, /你再加 [36] 万/);
  assert.deepEqual(counter.offer, side(0, [botLot]));
  const settled = await ack(host, "respondTradeProposal", { code, tradeId: counter.id, accepted: true });
  assert.equal(settled.ok, true);
  assert.ok(settled.game.ownLotIds.includes(botLot));
  assert.equal(settled.game.cash, buyerCash - counter.request.cash);
  assert.equal(getPlayer(settled.room, target.id).cash, 5 + counter.request.cash);
  const duplicate = await ack(host, "respondTradeProposal", { code, tradeId: counter.id, accepted: true });
  assert.match(duplicate.error, /已经失效/);

  const incomingHuman = received(guest, "tradeProposal", (proposal) => proposal.fromId === created.selfId);
  const humanOffer = await ack(host, "createTradeProposal", {
    code, targetId: joined.selfId, trade: { offer: side(0, [botLot]), request: side(1) },
  });
  assert.deepEqual(await incomingHuman, humanOffer.proposal);
  const counterNotice = received(host, "tradeResolved", (result) => result.proposal.id === humanOffer.proposal.id);
  assert.equal((await ack(guest, "respondTradeProposal", {
    code, tradeId: humanOffer.proposal.id, accepted: false, countering: true,
  })).ok, true);
  assert.match((await counterNotice).text, /正在提出还价/);
  const incomingHumanCounter = received(host, "tradeProposal", (proposal) => proposal.fromId === joined.selfId);
  const humanCounter = await ack(guest, "createTradeProposal", {
    code, targetId: created.selfId, trade: { offer: side(2), request: side(0, [botLot]) },
  });
  assert.deepEqual(await incomingHumanCounter, humanCounter.proposal);
  const humanSettled = await ack(host, "respondTradeProposal", {
    code, tradeId: humanCounter.proposal.id, accepted: true,
  });
  assert.equal(humanSettled.ok, true);
  assert.equal(humanSettled.game.ownLotIds.includes(botLot), false);
  assert.equal(humanSettled.game.cash, settled.game.cash + 2);
});

test("方案B AI谈判期留空地、主动提案、全员确认/取消确认与今年/去年收入统计", { timeout: 10000 }, async (t) => {
  const { createAppServer } = await import("../server/index.js");
  const { chooseNextBotShopMove, proposeBotTrade } = await import("../server/aiEngine.js");
  const { io: ioClient } = await import("socket.io-client");
  const srv = createAppServer({ port: 0, host: "127.0.0.1" });
  await srv.start();
  t.after(() => srv.stop());
  const url = `http://127.0.0.1:${srv.server.address().port}`;
  const connect = () => new Promise((resolve) => {
    const c = ioClient(url, { auth: { testMode: "1" }, transports: ["websocket"], reconnection: false });
    c.on("connect", () => resolve(c));
  });
  const [p1, p2, p3] = await Promise.all([connect(), connect(), connect()]);
  for (const c of [p1, p2, p3]) t.after(() => c.close());
  const ack = (c, ev, payload) => c.timeout(2500).emitWithAck(ev, payload);

  const created = await ack(p1, "createRoom", { nickname: "陈志明" });
  const { code } = created.room;
  await ack(p2, "joinRoom", { code, nickname: "林美莲" });
  await ack(p3, "joinRoom", { code, nickname: "黄国强" });
  await ack(p1, "startGame", { code });
  const toShop = await ack(p1, "debugAction", { code, action: "toShopDraft" });
  assert.equal(toShop.ok, true);

  const roomObj = srv.store.get(code);
  const [, p2Player, p3Player] = roomObj.players;
  const p2Id = p2Player.id;
  // Both sides have an empty lot the other can connect. The income check uses
  // a separate property so the proposal is independent of the shuffled draft.
  roomObj.game.ownedLots[created.selfId] = [2, 12, 27, 39, 51];
  roomObj.game.ownedLots[p2Id] = [1, 15];
  roomObj.game.ownedLots[p3Player.id] = [61, 63, 65, 69, 80];

  const shop1 = toShop.game.shopCards[0];
  const placed = await ack(p1, "placeShopTile", { code, lotId: 27, shopId: shop1.id });
  assert.equal(placed.ok, true);
  assert.equal(placed.game.playerIncomeSummary[created.selfId].currentEstimated, 1);
  assert.equal(placed.game.playerIncomeSummary[created.selfId].lastRound, null);

  // 2. Plan B: onlyComplete=true must not place a single incomplete shop when no full chain is possible
  roomObj.game.shopDrafts[p2Id] = [{ id: "restaurant", name: "饭店", mark: "饭", size: 6, image: "" }];
  assert.equal(chooseNextBotShopMove(roomObj, p2Id, { onlyComplete: true }), null);
  assert.ok(chooseNextBotShopMove(roomObj, p2Id, { onlyComplete: false }));

  // 3. Proactive AI trade proposal must be valid
  const proposal = proposeBotTrade(roomObj, p2Id, created.selfId);
  assert.ok(proposal && proposal.trade && proposal.note);
  assert.match(proposal.reason, /^.{15,26}$/u);
  const record = createTradeRecord(roomObj, p2Id, created.selfId, proposal.trade);
  record.reason = proposal.reason;
  roomObj.game.pendingTrades[record.id] = record;
  assert.equal(personalGameState(roomObj, created.selfId).pendingIncomingTrades[0].reason, proposal.reason);
  delete roomObj.game.pendingTrades[record.id];
  assert.equal(validateTrade(roomObj, { fromId: p2Id, toId: created.selfId, ...proposal.trade }), null);

  // 4. All-players confirmation & cancelShopPlacementConfirm
  const c1 = await ack(p1, "confirmShopPlacement", { code });
  assert.equal(c1.game.phase, "shop-draft");
  assert.equal(c1.game.shopReadyCount, 1);
  const cancel1 = await ack(p1, "cancelShopPlacementConfirm", { code });
  assert.equal(cancel1.game.shopReadyCount, 0);
  assert.equal(cancel1.game.shopPlacementConfirmed, false);

  await ack(p1, "confirmShopPlacement", { code });
  await ack(p2, "confirmShopPlacement", { code });
  const c3 = await ack(p3, "confirmShopPlacement", { code });
  assert.equal(c3.game.phase, "income");
  assert.equal(c3.game.incomeHistory[1][created.selfId], 1);

  // 5. All-players agreeNextRound & cancelAgreeNextRound
  const a1 = await ack(p1, "agreeNextRound", { code });
  assert.equal(a1.game.phase, "income");
  assert.equal(a1.game.nextRoundReadyCount, 1);
  const ca1 = await ack(p1, "cancelAgreeNextRound", { code });
  assert.equal(ca1.game.nextRoundReadyCount, 0);

  await ack(p1, "agreeNextRound", { code });
  await ack(p2, "agreeNextRound", { code });
  const a3 = await ack(p3, "agreeNextRound", { code });
  assert.equal(a3.game.phase, "building-draft");
  assert.equal(a3.game.round, 2);
  assert.equal(a3.game.playerIncomeSummary[created.selfId].lastRound, 1);
  assert.equal(a3.game.playerIncomeSummary[created.selfId].currentEstimated, 1);
});

test("等待室保座、旧连接失效、离线托管及同桌重开", { timeout: 10000 }, async (t) => {
  const { createAppServer } = await import("../server/index.js");
  const { io: ioClient } = await import("socket.io-client");
  const srv = createAppServer({ port: 0, host: "127.0.0.1", offlineGraceMs: 300 });
  await srv.start();
  t.after(() => srv.stop());
  const url = `http://127.0.0.1:${srv.server.address().port}`;
  const connect = async () => {
    const client = ioClient(url, { auth: { testMode: "1" }, transports: ["websocket"], reconnection: false });
    t.after(() => client.close());
    await once(client, "connect");
    return client;
  };
  const waitFor = (client, event, predicate) => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      client.off(event, listener);
      reject(new Error(`等待 ${event} 超时`));
    }, 5500);
    const listener = (message) => {
      if (!predicate(message)) return;
      clearTimeout(timeout);
      client.off(event, listener);
      resolve(message);
    };
    client.on(event, listener);
  });
  const ack = (client, event, payload) => client.timeout(2500).emitWithAck(event, payload);
  const [host, guest, offline, returnee, replacement] = await Promise.all(Array.from({ length: 5 }, connect));
  const created = await ack(host, "createRoom", { nickname: "房主" });
  const { code } = created.room;
  const second = await ack(guest, "joinRoom", { code, nickname: "访客" });
  const third = await ack(offline, "joinRoom", { code, nickname: "暂离玩家" });
  const credentials = { code, playerId: third.selfId, token: third.token };
  const waitingOffline = waitFor(host, "roomState", (state) => state.players.some(
    (player) => player.id === third.selfId && !player.connected,
  ));
  offline.close();
  assert.equal((await waitingOffline).players.length, 3);
  assert.match((await ack(returnee, "resumeRoom", { ...credentials, token: undefined })).error, /凭证无效/);
  assert.equal((await ack(returnee, "resumeRoom", credentials)).selfId, third.selfId);
  assert.equal((await ack(replacement, "resumeRoom", {
    code, playerId: second.selfId, token: second.token,
  })).selfId, second.selfId);
  assert.match((await ack(guest, "confirmShopPlacement", { code })).error, /没有找到你的座位/);


  const started = await ack(host, "startGame", { code });
  assert.equal(started.ok, true);
  assert.equal((await ack(host, "restartGame", { code })).ok, false);
  const guestDraft = await ack(replacement, "resumeRoom", {
    code, playerId: second.selfId, token: second.token,
  });
  const shopDraft = waitFor(host, "gameState", ({ game }) => game.phase === "shop-draft");
  returnee.close();
  for (const [client, snapshot] of [[host, started], [replacement, guestDraft]]) {
    assert.equal((await ack(client, "confirmBuildingDraft", {
      code, kept: snapshot.game.buildingCards.slice(0, snapshot.game.buildingKeepCount),
    })).ok, true);
  }
  const draftState = await shopDraft;
  assert.equal(draftState.game.eventLog.filter(({ text }) => text.includes("系统代为托管")).length, 1);
  const secondDisconnected = waitFor(host, "roomState", (state) => state.players.some(
    (player) => player.id === second.selfId && !player.connected,
  ));
  replacement.close();
  await secondDisconnected;
  const trade = await ack(host, "createTradeProposal", {
    code, targetId: second.selfId, trade: { offer: { cash: 1 } },
  });
  assert.equal(trade.ok, true);
  const resumed = await ack(guest, "resumeRoom", { code, playerId: second.selfId, token: second.token });
  assert.deepEqual(resumed.game.pendingIncomingTrades, [trade.proposal]);
  const room = srv.store.get(code);
  const saved = room.game.pendingTrades[trade.proposal.id];
  const expired = waitFor(guest, "tradeResolved", ({ proposal }) => proposal.id === saved.id);
  const income = waitFor(host, "gameState", ({ game }) => game.phase === "income");
  await ack(host, "confirmShopPlacement", { code });
  await ack(guest, "confirmShopPlacement", { code });
  assert.equal((await expired).accepted, false);
  assert.ok(Object.values((await income).game.placedShops).some((shop) => shop.ownerId === third.selfId));
  assert.deepEqual(room.game.pendingTrades, {});
  assert.match(validateTrade(room, saved), /当前阶段不能交易/);
  assert.equal((await ack(guest, "respondTradeProposal", {
    code, tradeId: saved.id, accepted: true,
  })).ok, false);

  room.game.pendingTrades[saved.id] = saved;
  const next = waitFor(host, "gameState", ({ game }) => game.round === 2);
  await ack(host, "agreeNextRound", { code });
  await ack(guest, "agreeNextRound", { code });
  await next;
  assert.deepEqual(room.game.pendingTrades, {});
  assert.match(validateTrade(room, saved), /已经失效/);
  const finished = await ack(host, "debugAction", { code, action: "finishGame" });
  assert.equal(finished.game.round, 6);
  assert.equal(finished.game.phase, "final");
  assert.equal((await ack(guest, "restartGame", { code })).ok, false);
  const replay = waitFor(guest, "gameStarted", ({ game }) => game.round === 1);
  const restarted = await ack(host, "restartGame", { code });
  assert.equal(restarted.game.phase, "building-draft");
  assert.equal((await replay).room.code, code);
  assert.deepEqual(restarted.room.players.map(({ id, avatarId, color }) => [id, avatarId, color]),
    finished.room.players.map(({ id, avatarId, color }) => [id, avatarId, color]));
  assert.ok(restarted.room.players.every(({ cash }) => cash === 5));
});

test("转让连片中间一格会拆开卖方商铺并合并买方商铺", () => {
  const store = new RoomStore();
  const { room, player: seller } = store.createRoom({ nickname: "卖方" });
  const { player: buyer } = store.joinRoom({ code: room.code, nickname: "买方" });
  store.addBotToRoom(room.code);
  startGameInRoom(room);
  const shop = { id: "tea", name: "茶馆", size: 3 };
  room.game.phase = "shop-draft";
  room.game.ownedLots[seller.id] = [6, 7, 8];
  room.game.ownedLots[buyer.id] = [3, 11];
  room.game.placedShops = Object.fromEntries(
    [[6, seller], [7, seller], [8, seller], [3, buyer], [11, buyer]].map(([lot, player]) => [
      lot, { ...shop, ownerId: player.id, ownerName: player.name },
    ]),
  );
  const trade = createTradeRecord(room, seller.id, buyer.id, { offer: { lots: [7] } });
  assert.equal(applyTrade(room, trade), null);
  const rows = calculateIncomeRows(room.game.placedShops);
  assert.deepEqual(rows.filter((row) => row.playerId === seller.id).map((row) => row.income), [1, 1]);
  const [merged] = rows.filter((row) => row.playerId === buyer.id);
  assert.deepEqual(merged.lotIds, [3, 7, 11]);
  assert.equal(merged.income, 5);
});

test("局域网地址过滤代理网卡并优先返回 Wi-Fi 地址", async (t) => {
  const { createAppServer, getLanUrls } = await import("../server/index.js");
  const ipv4 = (address, internal = false) => ({ family: "IPv4", address, internal });
  const interfaces = {
    eth0: [ipv4("198.18.0.1"), ipv4("198.19.0.1"), ipv4("10.1.2.3"), ipv4("169.254.1.2")],
    en1: [ipv4("192.168.1.20"), ipv4("127.0.0.2", true)],
    en0: [ipv4("172.20.1.30")],
    utun1: [ipv4("192.168.1.11")],
    bridge0: [ipv4("192.168.1.12")],
  };
  assert.deepEqual(getLanUrls(4288, interfaces), [
    "http://172.20.1.30:4288/", "http://192.168.1.20:4288/", "http://10.1.2.3:4288/",
  ]);
  const mockedInterfaces = t.mock.method(os, "networkInterfaces", () => interfaces);
  const server = createAppServer({ port: 0, host: "127.0.0.1" });
  t.after(() => server.stop());
  await server.start();
  const { port } = server.server.address();
  const local = `http://127.0.0.1:${port}/`;
  const fetchInfo = async () => (await fetch(new URL("/api/network-info", local))).json();
  assert.deepEqual(await fetchInfo(), { local, lan: getLanUrls(port, interfaces), preferredLan: `http://172.20.1.30:${port}/` });
  mockedInterfaces.mock.mockImplementation(() => ({ eth0: [ipv4("198.18.0.1")] }));
  assert.deepEqual(await fetchInfo(), { local, lan: [], preferredLan: null });
});

test("撤回仅适用于本轮、未确认且未成交或锁定的商铺", () => {
  const store = new RoomStore();
  const { room, player } = store.createRoom({ nickname: "房主" });
  const { player: buyer } = store.joinRoom({ code: room.code, nickname: "买家" });
  store.addBotToRoom(room.code);
  startGameInRoom(room);
  room.game.ownedLots[player.id] = [1, 2];
  dealShopTilesForRound(room);
  const tile = room.game.shopDrafts[player.id][0];
  assert.equal(placeShopTileForPlayer(room, player.id, 1, tile.id).error, null);
  assert.equal(confirmShopPlacementForPlayer(room, player.id).error, null);
  assert.match(undoPlaceShop(room, player.id, 1).error, /已确认/);
  assert.equal(cancelShopPlacementConfirmForPlayer(room, player.id).error, null);

  const trade = createTradeRecord(room, buyer.id, player.id, {
    offer: { cash: 1 },
    request: { lots: [1] },
  });
  room.game.pendingTrades[trade.id] = trade;
  assert.match(undoPlaceShop(room, player.id, 1).error, /正在交易报价中/);
  delete room.game.pendingTrades[trade.id];
  assert.equal(executeTrade(room, trade), null);
  assert.match(undoPlaceShop(room, buyer.id, 1).error, /未成交/);
  assert.deepEqual(personalGameState(room, buyer.id).placedThisRoundLots, []);

  assert.equal(placeShopTileForPlayer(room, player.id, 2, room.game.shopDrafts[player.id][0].id).error, null);
  advanceToNextRound(room);
  assert.deepEqual(personalGameState(room, player.id).placedThisRoundLots, []);
  dealShopTilesForRound(room);
  assert.match(undoPlaceShop(room, player.id, 2).error, /本轮/);
});

test("AI 掌柜按添加顺序循环分配性格并公开标签", () => {
  const store = new RoomStore();
  const { room } = store.createRoom({ nickname: "房主" });
  for (let i = 0; i < 3; i += 1) assert.ok(store.addBotToRoom(room.code).player);
  const summary = publicRoom(room);
  assert.equal(summary.aiDifficulty, "standard");
  assert.deepEqual(summary.players.map((p) => [p.aiPersonality, p.aiPersonalityLabel]), [
    [null, null], ["abacus", "精明算盘"], ["tycoon", "扩店狂魔"], ["neighbor", "互惠邻居"],
  ]);
  store.removeBotFromRoom(room.code, summary.players[3].id);
  assert.equal(store.addBotToRoom(room.code).player.aiPersonality, "abacus");
});

test("联机交易互斥，取消还价、撤回、超时或断线后可继续交易", { timeout: 10000 }, async (t) => {
  const { createAppServer } = await import("../server/index.js");
  const { io: ioClient } = await import("socket.io-client");
  const srv = createAppServer({ port: 0, host: "127.0.0.1" });
  await srv.start();
  t.after(() => srv.stop());
  const url = `http://127.0.0.1:${srv.server.address().port}`;
  const connect = async () => {
    const client = ioClient(url, { transports: ["websocket"], reconnection: false });
    t.after(() => client.close());
    await once(client, "connect", { signal: AbortSignal.timeout(2000) });
    return client;
  };
  const [a, b, c] = await Promise.all([connect(), connect(), connect()]);
  const ack = (client, event, payload = {}) => client.timeout(2500).emitWithAck(event, payload);
  const { room: { code }, selfId: aId } = await ack(a, "createRoom", { nickname: "甲" });
  const { selfId: bId } = await ack(b, "joinRoom", { code, nickname: "乙" });
  const { selfId: cId } = await ack(c, "joinRoom", { code, nickname: "丙" });
  assert.ok((await ack(a, "startGame")).ok);

  const propose = (client, targetId, tradeId) => ack(client, "createTradeProposal", {
    targetId, trade: { offer: { cash: 1 } }, ...(tradeId ? { tradeId } : {}),
  });
  const counter = (client, tradeId) => ack(client, "respondTradeProposal", {
    tradeId, accepted: false, countering: true,
  });
  const nextEvent = (client, event) => once(client, event, { signal: AbortSignal.timeout(2000) });
  const assertTargetBusy = async (client, targetId, name) => {
    assert.deepEqual(await propose(client, targetId), {
      ok: false, error: `${name} 正在与其他掌柜交易中，请稍候再试。`,
    });
  };

  const pendingForC = nextEvent(c, "gameState");
  const { proposal: first } = await propose(a, bId);
  assert.deepEqual(new Set((await pendingForC)[0].game.busyTradePlayerIds), new Set([aId, bId]));
  assert.deepEqual((await ack(a, "syncRoom")).game.outgoingPendingTrade, first);
  assert.deepEqual((await ack(b, "syncRoom")).game.pendingIncomingTrades, [first]);
  assert.equal((await ack(c, "syncRoom")).game.outgoingPendingTrade, null);
  await assertTargetBusy(c, bId, "乙");
  await assertTargetBusy(c, aId, "甲");
  for (const client of [a, b]) {
    assert.deepEqual(await propose(client, cId), {
      ok: false, error: "你当前正有一笔进行中的交易，请先处理完再发起新交易。",
    });
  }

  const draftingForC = nextEvent(c, "gameState");
  const counterReply = await counter(b, first.id);
  assert.equal(counterReply.game.activeCounterTradeId, first.id);
  assert.ok(counterReply.game.activeCounterRemainingMs > 0 && counterReply.game.activeCounterRemainingMs <= COUNTER_DRAFT_TTL_MS);
  assert.deepEqual(new Set((await draftingForC)[0].game.busyTradePlayerIds), new Set([aId, bId]));
  assert.equal((await ack(a, "syncRoom")).game.outgoingPendingTrade, null);
  await assertTargetBusy(c, bId, "乙");
  await assertTargetBusy(c, aId, "甲");

  const draftCancelled = nextEvent(c, "gameState");
  assert.ok((await ack(b, "cancelCounterDraft", { tradeId: first.id })).ok);
  assert.deepEqual((await draftCancelled)[0].game.busyTradePlayerIds, []);
  assert.equal((await ack(b, "syncRoom")).game.activeCounterRemainingMs, 0);
  const { proposal: second } = await propose(c, bId);
  const settled = await ack(b, "respondTradeProposal", { tradeId: second.id, accepted: true });
  assert.ok(settled.ok);
  assert.equal(settled.game.cash, 6);
  assert.deepEqual(settled.game.busyTradePlayerIds, []);

  const { proposal: third } = await propose(a, bId);
  assert.equal((await ack(b, "cancelTradeProposal", { tradeId: third.id })).ok, false);
  const withdrawn = nextEvent(b, "tradeResolved");
  assert.ok((await ack(a, "cancelTradeProposal", { tradeId: third.id })).ok);
  assert.deepEqual((await withdrawn)[0], { accepted: false, text: "甲 撤回了交易提议。", proposal: third });
  assert.deepEqual((await ack(c, "syncRoom")).game.busyTradePlayerIds, []);

  const { proposal: fourth } = await propose(a, bId);
  assert.ok((await counter(b, fourth.id)).ok);
  const { game } = srv.store.get(code);
  game.counterDrafts[bId][aId].updatedAt -= COUNTER_DRAFT_TTL_MS;
  assert.match((await propose(b, aId, fourth.id)).error, /已经失效/);
  const { proposal: fifth } = await propose(c, bId);
  assert.ok(fifth.id);
  const disconnectResolved = nextEvent(c, "tradeResolved");
  b.close();
  assert.equal((await disconnectResolved)[0].proposal.id, fifth.id);
  assert.deepEqual((await ack(c, "syncRoom")).game.busyTradePlayerIds, []);
});

test("谈判桌续接还价链并向房间广播喊话和快捷回应", { timeout: 10000 }, async (t) => {
  const { createAppServer } = await import("../server/index.js");
  const { io: ioClient } = await import("socket.io-client");
  const srv = createAppServer({ port: 0, host: "127.0.0.1" });
  await srv.start();
  t.after(() => srv.stop());
  const url = `http://127.0.0.1:${srv.server.address().port}`;
  const connect = async () => {
    const client = ioClient(url, { transports: ["websocket"], reconnection: false });
    t.after(() => client.close());
    await once(client, "connect");
    return client;
  };
  const ack = (client, event, payload) => client.timeout(2500).emitWithAck(event, payload);
  const [host, guest] = await Promise.all([connect(), connect()]);
  const created = await ack(host, "createRoom", { nickname: "房主" });
  const { code } = created.room;
  const joined = await ack(guest, "joinRoom", { code, nickname: "访客" });
  const room = srv.store.get(code);
  srv.store.addBotToRoom(code);
  startGameInRoom(room);
  const player = room.players.find(({ id }) => id === created.selfId);
  const bot = room.players.find(({ isBot }) => isBot);
  room.aiDifficulty = "sharp";
  room.game.ownedLots[created.selfId] = [19];
  room.game.ownedLots[joined.selfId] = [22];
  assert.equal((await ack(host, "broadcastShout", { kind: "sell-lot", lotId: 19 })).ok, false);
  room.game.phase = "shop-draft";
  room.game.shopDrafts[created.selfId] = [SHOP_TYPES.find(({ id }) => id === "dimsum")];

  const offer = { offer: { lots: [19], cash: 2 }, request: { lots: [22] } };
  const firstPush = once(guest, "tradeProposal");
  const first = await ack(host, "proposeTrade", {
    targetId: joined.selfId, trade: offer, reason: "想连成一片".repeat(10),
  });
  assert.deepEqual((await firstPush)[0], first.proposal);
  assert.equal(first.proposal.counterRound, 0);
  assert.deepEqual(first.proposal.history, []);
  assert.equal(first.proposal.reason.length, 40);

  assert.equal((await ack(guest, "respondTradeProposal", {
    tradeId: first.proposal.id, accepted: false, countering: true,
  })).ok, true);
  let previous = first.proposal;
  for (let round = 1; round <= 5; round += 1) {
    const [sender, recipient, targetId] = round % 2
      ? [guest, host, created.selfId]
      : [host, guest, joined.selfId];
    const event = round === 1 ? "createTradeProposal" : round === 2 ? "counterTrade" : "proposeTrade";
    const pushed = once(recipient, "tradeProposal");
    const reply = await ack(sender, event, {
      targetId, trade: { offer: { cash: 1 } },
      ...(round === 2 ? { tradeId: previous.id } : {}),
    });
    assert.ok(reply.ok, reply.error);
    assert.deepEqual((await pushed)[0], reply.proposal);
    assert.equal(reply.proposal.counterRound, round);
    assert.deepEqual(reply.proposal.history, [...previous.history, {
      round: round - 1, fromName: previous.fromName, toName: previous.toName,
      summary: round === 1 ? "出 #19 + ¥2万 换 #22" : "出 ¥1万 换 无",
    }].slice(-4));
    previous = reply.proposal;
  }
  assert.deepEqual(Object.keys(room.game.pendingTrades), [previous.id]);

  assert.equal((await ack(host, "respondTradeProposal", {
    tradeId: previous.id, accepted: false,
  })).ok, true);
  const suppliedHistory = [{ round: 0, fromName: "访客", toName: "房主", summary: "出 ¥4万 换 点心店×1" }];
  const suppliedPush = once(guest, "tradeProposal");
  const supplied = await ack(host, "proposeTrade", {
    targetId: joined.selfId, trade: { offer: { cash: 1 } }, counterHistory: suppliedHistory,
  });
  assert.deepEqual((await suppliedPush)[0], supplied.proposal);
  assert.equal(supplied.proposal.counterRound, 1);
  assert.deepEqual(supplied.proposal.history, suppliedHistory);
  assert.ok((await ack(host, "cancelTradeProposal", { tradeId: supplied.proposal.id })).ok);

  const aiPush = once(host, "tradeProposal");
  const aiReply = await ack(host, "proposeTrade", {
    targetId: bot.id, trade: { request: { cash: 4 } },
  });
  assert.equal(aiReply.autoCountered, true);
  const [aiCounter] = await aiPush;
  assert.ok(aiCounter.reason);
  assert.equal(aiCounter.counterRound, 1);
  assert.deepEqual(aiCounter.history, [{
    round: 0, fromName: player.name, toName: bot.name, summary: "出 无 换 ¥4万",
  }]);

  assert.equal((await ack(host, "broadcastShout", { kind: "sell-lot", lotId: 22 })).ok, false);
  const shoutPush = once(guest, "tableShout");
  const shoutReply = await ack(host, "broadcastShout", { kind: "sell-lot", lotId: "19" });
  assert.equal(shoutReply.ok, true);
  assert.deepEqual((await shoutPush)[0], shoutReply.shout);
  assert.deepEqual(shoutReply.shout, {
    id: shoutReply.shout.id, playerId: player.id, playerName: player.name, color: player.color,
    kind: "sell-lot", lotId: 19, shopId: null, text: "出 #19 地块，欢迎带价来聊",
    createdAt: player.lastShoutAt,
  });
  assert.equal((await ack(host, "broadcastShout", { kind: "swap-lot", lotId: 19 })).ok, false);
  player.lastShoutAt = Date.now() - 4000;
  assert.equal((await ack(host, "broadcastShout", { kind: "sell-shop", shopId: "tea" })).ok, false);
  const shopShout = await ack(host, "broadcastShout", { kind: "sell-shop", shopId: "dimsum" });
  assert.equal(shopShout.shout.text, "手上有闲置点心店，换钱或换地");
  const wantShout = await ack(guest, "broadcastShout", { kind: "want-shop", shopId: "dimsum" });
  assert.equal(wantShout.shout.text, "求购点心店，价格好商量");

  assert.equal((await ack(host, "sendQuickReaction", { reactionId: "toString" })).ok, false);
  for (const [reactionId, text] of [
    ["more-cash", "加点钱！"], ["deal", "爽快成交"], ["thinking", "容我想想"],
    ["no-sell", "这地不卖"], ["lets-talk", "来聊聊？"], ["nice", "好布局！"],
  ]) {
    const pushed = once(guest, "playerReaction");
    assert.deepEqual(await ack(host, "sendQuickReaction", { reactionId }), { ok: true });
    const [reaction] = await pushed;
    assert.ok(reaction.id);
    assert.deepEqual(reaction, {
      id: reaction.id, playerId: player.id, reactionId, text, createdAt: player.lastReactionAt,
    });
    assert.equal((await ack(host, "sendQuickReaction", { reactionId })).ok, false);
    player.lastReactionAt = Date.now() - 2000;
  }
});

test("单人谈判桌会广播 AI 成交，并在冷却后续接报价，首年双地仍留手", { timeout: 14000 }, async (t) => {
  const { createAppServer } = await import("../server/index.js");
  const { io: ioClient } = await import("socket.io-client");
  const srv = createAppServer({ port: 0, host: "127.0.0.1" });
  await srv.start();
  t.after(() => srv.stop());
  const host = ioClient(`http://127.0.0.1:${srv.server.address().port}`, {
    auth: { testMode: "1" }, transports: ["websocket"], reconnection: false,
  });
  t.after(() => host.close());
  await once(host, "connect", { signal: AbortSignal.timeout(2000) });
  const ack = (event, payload) => host.timeout(2500).emitWithAck(event, payload);
  const created = await ack("createRoom", { nickname: "房主" });
  const { code } = created.room;
  assert.equal((await ack("debugAction", { action: "fillBots" })).ok, true);
  assert.equal((await ack("startGame", { code })).ok, true);

  const room = srv.store.get(code);
  const [a, b, c] = room.players.filter((player) => player.isBot);
  const received = [];
  host.on("tradeProposal", (proposal) => received.push(proposal));
  const firstOffer = once(host, "tradeProposal", { signal: AbortSignal.timeout(8500) });
  const botReaction = once(host, "playerReaction", { signal: AbortSignal.timeout(8500) });
  assert.equal((await ack("debugAction", { action: "toShopDraft" })).ok, true);
  const { game } = room;
  game.ownedLots = { [created.selfId]: [44, 72], [a.id]: [1, 16], [b.id]: [2, 17], [c.id]: [43, 71] };
  const florist = SHOP_TYPES.find(({ id }) => id === "florist");
  game.shopDrafts = { [created.selfId]: [], [a.id]: [florist, florist], [b.id]: [florist, florist], [c.id]: [] };

  const [[offer], [reaction]] = await Promise.all([firstOffer, botReaction]);
  assert.equal(offer.fromId, c.id);
  assert.equal(offer.toId, created.selfId);
  assert.equal(reaction.reactionId, "deal");
  const speaker = [a, b].find(({ id }) => id === reaction.playerId);
  assert.ok(speaker);
  assert.deepEqual(reaction, {
    id: reaction.id, playerId: speaker.id, reactionId: "deal", text: "爽快成交", createdAt: speaker.lastReactionAt,
  });
  assert.ok(game.eventLog.some(({ text, type }) => type === "trade" && text.includes("AI 掌柜成交")));
  for (const { id } of [a, b]) {
    const [one, two] = game.ownedLots[id];
    assert.ok(getNeighborIds(one).includes(two));
  }

  const secondOffer = once(host, "tradeProposal", { signal: AbortSignal.timeout(7500) });
  const declined = await ack("respondTradeProposal", { tradeId: offer.id, accepted: false });
  const declinedAt = Date.now();
  assert.equal(declined.ok, true);
  assert.deepEqual(declined.game.pendingIncomingTrades, []);
  const [next] = await secondOffer;
  assert.ok(Date.now() - declinedAt >= 2900);
  assert.equal(received.length, 2);
  assert.equal(next.fromId, c.id);
  assert.notDeepEqual(next.request.lots, offer.request.lots);
  assert.equal((await ack("respondTradeProposal", { tradeId: next.id, accepted: false })).ok, true);

  const income = new Promise((resolve) => {
    const onState = ({ game: snapshot }) => {
      if (snapshot.phase !== "income") return;
      host.off("gameState", onState);
      resolve(snapshot);
    };
    host.on("gameState", onState);
  });
  assert.equal((await ack("confirmShopPlacement", { code })).ok, true);
  assert.deepEqual((await income).placedShops, {});
  assert.equal(game.shopDrafts[a.id].length, 2);
  assert.equal(game.shopDrafts[b.id].length, 2);
});
