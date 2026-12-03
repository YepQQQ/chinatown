import { randomUUID } from "node:crypto";
import { SHOP_BY_ID } from "../shared/constants.js";
import {
  COUNTER_DRAFT_TTL_MS,
  activeCounterDrafts,
  addGameEvent,
  agreeNextRoundForPlayer,
  busyTradePlayerIds,
  cancelAgreeNextRoundForPlayer,
  cancelShopPlacementConfirmForPlayer,
  confirmBuildingDraftForPlayer,
  confirmShopPlacementForPlayer,
  dealShopTilesForRound,
  executeTrade,
  expireTrades,
  publicGameTrade,
  undoPlaceShop,
  personalGameState,
  placeShopTileForPlayer,
  startGameInRoom,
  restartGameInRoom,
  updatePlayerStats,
} from "./gameEngine.js";
import { publicRoom } from "./roomStore.js";
import {
  chooseBotBuildingDraft,
  chooseNextBotShopMove,
  evaluateBotTrade,
  findBestBotToBotTrade,
  proposeBotTrade,
} from "./aiEngine.js";
import { createTradeRecord, validateTrade } from "./tradeEngine.js";
import {
  advanceIncomeNow,
  assertTestHost,
  auditRoom,
  autoKeepBuildingDrafts,
  buildShowcaseBoard,
  dealShopDraftsNow,
  fillRoomWithTestPlayers,
  finishGameNow,
  jumpToRound,
  placeTestChain,
  runFullFlowAudit,
  settleShopDraftNow,
} from "./debugAudit.js";

const QUICK_REACTIONS = {
  "more-cash": "加点钱！",
  deal: "爽快成交",
  thinking: "容我想想",
  "no-sell": "这地不卖",
  "lets-talk": "来聊聊？",
  nice: "好布局！",
};

export function registerSocketHandlers(io, store, { offlineGraceMs = 10_000 } = {}) {
  function emitToPlayer(player, event, payload) {
    if (player?.socketId) {
      io.to(player.socketId).emit(event, payload);
    }
  }

  function emitRoom(room) {
    io.to(room.code).emit("roomState", publicRoom(room));
  }

  function emitGameStarted(room) {
    const pubRoom = publicRoom(room);
    room.players.forEach((player) => {
      emitToPlayer(player, "gameStarted", {
        room: pubRoom,
        game: personalGameState(room, player.id),
      });
    });
  }

  function emitGameState(room) {
    const { game } = room;
    clearTimeout(room._counterDraftTimer);
    const drafts = Object.values(activeCounterDrafts(game)).flatMap(Object.values);
    if (drafts.length) {
      const expiresAt = Math.min(...drafts.map(({ updatedAt }) => updatedAt)) + COUNTER_DRAFT_TTL_MS;
      room._counterDraftTimer = setTimeout(() => {
        if (store.get(room.code) === room && room.game === game) emitGameState(room);
      }, Math.max(0, expiresAt - Date.now()));
      room._counterDraftTimer.unref?.();
    }
    for (const trade of room.expiredTrades || []) {
      const result = { accepted: false, text: "本年度交易提议已失效。", proposal: publicGameTrade(room, trade) };
      for (const player of room.players) {
        if (player.id === trade.fromId || player.id === trade.toId) emitToPlayer(player, "tradeResolved", result);
      }
    }
    delete room.expiredTrades;
    const pubRoom = publicRoom(room);
    room.players.forEach((player) => {
      emitToPlayer(player, "gameState", {
        room: pubRoom,
        game: personalGameState(room, player.id),
      });
    });
  }

  function clearBotTimers(room) {
    for (const timer of room._botTimers || []) clearTimeout(timer);
    room._botTimers = new Set();
    room._botScheduleKey = null;
    room._botBuildQueued = new Set();
  }

  function queueBotAction(room, delay, phase, action) {
    const game = room.game;
    const round = game.round;
    const timers = (room._botTimers ??= new Set());
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (store.get(room.code) !== room || room.game !== game || game.round !== round || game.phase !== phase) return;
      if (!room.players.some((player) => !player.isBot && player.connected)) return;
      action();
    }, delay);
    timer.unref?.();
    timers.add(timer);
  }

  function emitPlayerReaction(room, player, reactionId, createdAt = Date.now()) {
    player.lastReactionAt = createdAt;
    io.to(room.code).emit("playerReaction", {
      id: randomUUID(), playerId: player.id, reactionId, text: QUICK_REACTIONS[reactionId], createdAt,
    });
  }

  function queueCompleteBuild(room, bot, delay) {
    const { game } = room;
    if (!bot?.isBot || game.phase !== "shop-draft" || game.shopReady[bot.id]) return;
    if (room.players.filter((player) => !player.isBot && player.connected)
      .every((player) => game.shopReady[player.id])) return;
    const queued = (room._botBuildQueued ??= new Set());
    if (queued.has(bot.id)) return;
    queued.add(bot.id);
    queueBotAction(room, delay, "shop-draft", () => {
      queued.delete(bot.id);
      const move = chooseNextBotShopMove(room, bot.id, { onlyComplete: true });
      if (!move || placeShopTileForPlayer(room, bot.id, move.lotId, move.shopId).error) return;
      store.touch(room);
      emitGameState(room);
      queueCompleteBuild(room, bot, 420);
    });
  }

  function afterBotNegotiation(room, bot, human) {
    const negotiation = room._botNegotiation;
    if (negotiation?.game === room.game && negotiation.round === room.game.round) {
      negotiation.targetCooldowns.set(human.id, Date.now() + 3000);
    }
    queueCompleteBuild(room, bot, 500);
  }

  function scheduleBotActions(room) {
    const game = room?.game;
    if (!game) return;
    if (game.phase === "building-reveal") return;
    if (game.phase === "final") { clearBotTimers(room); return; }
    const bots = room.players.filter((player) => player.isBot);
    const connectedHumans = room.players.filter((player) => !player.isBot && player.connected);
    const offlineHumans = room.players.filter((player) => !player.isBot && !player.connected);
    if (!connectedHumans.length) { clearBotTimers(room); return; }

    const allHumansShopReady = connectedHumans.every((player) => game.shopReady?.[player.id]);
    const phaseKey = game.phase === "shop-draft"
      ? `${game.round}:${game.phase}:${allHumansShopReady ? "wrapup" : "negotiate"}`
      : `${game.round}:${game.phase}`;
    const key = `${phaseKey}:${offlineHumans.map(({ id }) => id).join(",")}`;
    if (room._botScheduleKey === key) return;
    clearBotTimers(room);
    room._botScheduleKey = key;
    const phase = game.phase;

    for (const player of offlineHumans) {
      const takeOver = () => {
        if (player.connected) return;
        const tradesExpired = expireTrades(room, player.id);
        const ready = { "building-draft": game.buildingReady, "shop-draft": game.shopReady, income: game.nextRoundReady };
        if (ready[phase]?.[player.id]) {
          if (tradesExpired) emitGameState(room);
          return;
        }
        if (!player.temporarilyManaged) {
          player.temporarilyManaged = true;
          addGameEvent(room, `${player.name} 暂离，系统代为托管`);
        }

        if (phase === "building-draft") {
          const result = confirmBuildingDraftForPlayer(room, player.id, chooseBotBuildingDraft(room, player.id));
          if (result.allReady) scheduleBuildingReveal(room);
        } else if (phase === "shop-draft") {
          const move = chooseNextBotShopMove(room, player.id);
          if (move) {
            const { error } = placeShopTileForPlayer(room, player.id, move.lotId, move.shopId);
            if (!error) queueBotAction(room, 320, phase, takeOver);
          } else {
            confirmShopPlacementForPlayer(room, player.id);
          }
        } else if (phase === "income") {
          agreeNextRoundForPlayer(room, player.id);
        }

        store.touch(room);
        emitGameState(room);
        if (game.phase !== phase) scheduleBotActions(room);
      };
      const elapsed = Date.now() - (player.disconnectedAt ?? Date.now());
      queueBotAction(room, Math.max(0, offlineGraceMs - elapsed), phase, takeOver);
    }

    if (phase === "building-draft") {
      bots.forEach((bot, index) => queueBotAction(room, 650 + index * 500, phase, () => {
        if (game.buildingReady[bot.id]) return;
        const { error, allReady } = confirmBuildingDraftForPlayer(room, bot.id, chooseBotBuildingDraft(room, bot.id));
        if (error) return;
        store.touch(room);
        emitGameState(room);
        if (allReady) scheduleBuildingReveal(room);
      }));
    } else if (phase === "shop-draft" && !allHumansShopReady) {
      bots.forEach((bot, index) => queueCompleteBuild(room, bot, 850 + index * 380));

      if (bots.length) {
        if (room._botNegotiation?.game !== game || room._botNegotiation.round !== game.round) {
          room._botNegotiation = {
            game, round: game.round, startedAt: Date.now(), offers: 0, sent: new Set(),
            targetCooldowns: new Map(), botSlots: new Set(),
          };
        }
        const negotiation = room._botNegotiation;
        const offerLimit = room.aiDifficulty === "easy" ? 2 : room.aiDifficulty === "sharp" ? 5 : 4;
        const offerDelay = room.aiDifficulty === "easy" ? 4500 : room.aiDifficulty === "sharp" ? 2000 : 2800;
        const offerTrade = () => {
          if (negotiation.offers >= offerLimit) return;
          const busy = busyTradePlayerIds(game);
          const targets = connectedHumans
            .filter((player) => player.connected && !game.shopReady[player.id] && !busy.has(player.id)
              && Date.now() >= (negotiation.targetCooldowns.get(player.id) ?? 0))
            .sort((a, b) => Number(a.id === negotiation.lastTarget) - Number(b.id === negotiation.lastTarget));
          for (const target of targets) {
            const orderedBots = [...bots].sort((a, b) =>
              Number(a.id === negotiation.lastBot) - Number(b.id === negotiation.lastBot));
            for (const proposer of orderedBots) {
              if (game.shopReady[proposer.id] || busy.has(proposer.id)) continue;
              const candidate = proposeBotTrade(room, proposer.id, target.id, negotiation.sent);
              if (!candidate) continue;
              const record = createTradeRecord(room, proposer.id, target.id, candidate.trade, { reason: candidate.reason });
              if (validateTrade(room, record)) continue;
              record.note = candidate.note;
              negotiation.lastBot = proposer.id;
              negotiation.lastTarget = target.id;
              negotiation.offers += 1;
              negotiation.sent.add(JSON.stringify([proposer.id, target.id, candidate.trade]));
              negotiation.nextOfferAt = Date.now() + 4000;
              game.pendingTrades[record.id] = record;
              addGameEvent(room, `${proposer.name} 向 ${target.name} 发起了交易提议。`, "trade");
              store.touch(room);
              emitToPlayer(target, "tradeProposal", publicGameTrade(room, record));
              emitGameState(room);
              if (negotiation.offers < offerLimit) queueBotAction(room, 4000, phase, offerTrade);
              return;
            }
          }
          queueBotAction(room, 1500, phase, offerTrade);
        };
        const nextOfferAt = negotiation.nextOfferAt ?? negotiation.startedAt + offerDelay;
        queueBotAction(room, Math.max(0, nextOfferAt - Date.now()), phase, offerTrade);

        if (bots.length > 1) {
          let nextSlotAt = Math.max(Date.now(), (negotiation.lastBotSlotAt ?? 0) + 4000);
          for (const slot of room.aiDifficulty === "easy" ? [3000] : [3000, 7000]) {
            if (negotiation.botSlots.has(slot)) continue;
            const slotAt = Math.max(nextSlotAt, negotiation.startedAt + slot);
            nextSlotAt = slotAt + 4000;
            queueBotAction(room, Math.max(0, slotAt - Date.now()), phase, () => {
              negotiation.botSlots.add(slot);
              negotiation.lastBotSlotAt = Date.now();
              const busy = busyTradePlayerIds(game);
              const candidate = findBestBotToBotTrade({
                ...room,
                players: room.players.filter((player) => !busy.has(player.id)),
              });
              if (!candidate) return;
              const { fromId, toId, reason } = candidate;
              const record = createTradeRecord(room, fromId, toId, candidate, { reason });
              if (executeTrade(room, record)) return;
              const proposal = publicGameTrade(room, record);
              addGameEvent(room, `AI 掌柜成交：${proposal.text}`, "trade");
              store.touch(room);
              emitGameState(room);
              const from = bots.find((bot) => bot.id === fromId);
              emitPlayerReaction(room, from, "deal");
              queueCompleteBuild(room, from, 500);
              queueCompleteBuild(room, bots.find((bot) => bot.id === toId), 750);
            });
          }
        }
      }
    } else if (phase === "shop-draft" && allHumansShopReady) {
      // Connected players have finished negotiating. Bots make their year-end placements.
      bots.forEach((bot, index) => {
        const wrapUpStep = () => {
          if (game.shopReady[bot.id]) return;
          const stillHumansReady = room.players
            .filter((player) => !player.isBot && player.connected)
            .every((player) => game.shopReady?.[player.id]);
          if (!stillHumansReady) return;
          const move = chooseNextBotShopMove(room, bot.id, { strategic: true });
          if (move) {
            const { error } = placeShopTileForPlayer(room, bot.id, move.lotId, move.shopId);
            if (error) return;
            store.touch(room);
            emitGameState(room);
            queueBotAction(room, 320, phase, wrapUpStep);
          } else {
            const { error } = confirmShopPlacementForPlayer(room, bot.id);
            if (error) return;
            store.touch(room);
            emitGameState(room);
            scheduleBotActions(room);
          }
        };
        queueBotAction(room, 360 + index * 260, phase, wrapUpStep);
      });
    } else if (phase === "income") {
      bots.forEach((bot, index) => queueBotAction(room, 1900 + index * 320, phase, () => {
        if (game.nextRoundReady[bot.id]) return;
        const { error } = agreeNextRoundForPlayer(room, bot.id);
        if (error) return;
        store.touch(room);
        emitGameState(room);
        scheduleBotActions(room);
      }));
    }
  }

  function scheduleBuildingReveal(room) {
    clearBotTimers(room);
    const timer = setTimeout(() => {
      room._botTimers.delete(timer);
      if (store.get(room.code) !== room || room.game?.phase !== "building-reveal") return;
      dealShopTilesForRound(room);
      store.touch(room);
      emitGameState(room);
      scheduleBotActions(room);
    }, 1300);
    timer.unref?.();
    room._botTimers.add(timer);
  }

  function leaveCurrent(socket, disconnected = false) {
    const code = socket.data.roomCode;
    const playerId = socket.data.playerId;
    if (!code) return;
    const ownedSeat = store.get(code)?.players.some(
      (player) => player.id === playerId && player.socketId === socket.id,
    );

    socket.leave(code);
    socket.data.roomCode = null;
    socket.data.playerId = null;

    const { room, deleted } = store.leaveRoom({
      code, playerId, socketId: socket.id, disconnected,
      onExpiry: ({ room: remaining }) => { if (remaining) emitRoom(remaining); },
    });
    if (room && !deleted) {
      if (room.game && ownedSeat) expireTrades(room, playerId);
      if (!room.players.some((player) => !player.isBot && player.connected)) clearBotTimers(room);
      else scheduleBotActions(room);
      emitRoom(room);
      if (room.game) emitGameState(room);
    }
  }

  io.on("connection", (socket) => {
    const publicEvents = new Set(["createRoom", "joinRoom", "resumeRoom", "leaveRoom"]);
    const onEvent = (event, handler) => {
      socket.on(event, (rawPayload, rawReply) => {
        const reply = typeof rawPayload === "function" && rawReply === undefined
          ? rawPayload
          : (typeof rawReply === "function" ? rawReply : null);
        const data = rawPayload && typeof rawPayload === "object" && !Array.isArray(rawPayload)
          ? rawPayload
          : {};
        if (!publicEvents.has(event)) {
          const room = store.get(socket.data.roomCode);
          const ownsSeat = room?.players.some(
            (player) => player.id === socket.data.playerId && player.socketId === socket.id,
          );
          if (!ownsSeat || (data.code && store.get(data.code) !== room)) {
            reply?.({ ok: false, error: "没有找到你的座位。" });
            return;
          }
        }
        handler(data, reply);
      });
    };

    onEvent("leaveRoom", (_data, reply) => {
      leaveCurrent(socket);
      reply?.({ ok: true });
    });

    onEvent("createRoom", ({ nickname, avatarId, color }, reply) => {
      leaveCurrent(socket);
      const { room, player } = store.createRoom({ nickname, avatarId, color, socketId: socket.id });
      socket.join(room.code);
      socket.data.roomCode = room.code;
      socket.data.playerId = player.id;

      reply?.({
        ok: true,
        selfId: player.id,
        token: player.token,
        room: publicRoom(room),
      });
      emitRoom(room);
    });

    onEvent("joinRoom", ({ nickname, code, avatarId, color }, reply) => {
      leaveCurrent(socket);
      const result = store.joinRoom({ code, nickname, avatarId, color, socketId: socket.id });
      if (result.error) {
        reply?.({ ok: false, error: result.error });
        return;
      }

      const { room, player } = result;
      socket.join(room.code);
      socket.data.roomCode = room.code;
      socket.data.playerId = player.id;

      reply?.({
        ok: true,
        selfId: player.id,
        token: player.token,
        room: publicRoom(room),
      });
      emitRoom(room);
    });

    onEvent("resumeRoom", ({ code, playerId, token }, reply) => {
      const result = store.resumePlayer({ code, playerId, token, socketId: socket.id });
      if (result.error) {
        reply?.({ ok: false, error: result.error });
        return;
      }

      const { room, player, oldSocketId } = result;
      if (socket.data.roomCode && (socket.data.roomCode !== room.code || socket.data.playerId !== player.id)) {
        leaveCurrent(socket);
      }
      if (oldSocketId && oldSocketId !== socket.id) {
        const oldSocket = io.sockets.sockets.get(oldSocketId);
        if (oldSocket) {
          oldSocket.data.roomCode = null;
          oldSocket.data.playerId = null;
          oldSocket.leave(room.code);
        }
      }
      socket.join(room.code);
      socket.data.roomCode = room.code;
      socket.data.playerId = player.id;

      reply?.({
        ok: true,
        selfId: player.id,
        token: player.token,
        room: publicRoom(room),
        game: personalGameState(room, player.id),
      });
      emitRoom(room);
      if (room.game) emitGameState(room);
      if (room.game?.phase === "building-reveal" && !room._botTimers?.size) scheduleBuildingReveal(room);
      else if (room.game) scheduleBotActions(room);
    });

    onEvent("syncRoom", (_data, reply) => {
      const room = store.get(socket.data.roomCode);
      reply?.({ ok: true, room: publicRoom(room), game: personalGameState(room, socket.data.playerId) });
    });

    onEvent("updatePlayerProfile", ({ code, avatarId, color }, reply) => {
      const room = store.get(code || socket.data.roomCode);
      if (!room || room.code !== socket.data.roomCode) {
        reply?.({ ok: false, error: "房间不存在。" });
        return;
      }
      const error = store.updatePlayerProfile({ room, playerId: socket.data.playerId, avatarId, color });
      if (error) {
        reply?.({ ok: false, error });
        return;
      }
      reply?.({ ok: true, room: publicRoom(room) });
      emitRoom(room);
    });

    onEvent("setAiDifficulty", ({ difficulty }, reply) => {
      const room = store.get(socket.data.roomCode);
      const error = store.setAiDifficulty({ room, playerId: socket.data.playerId, difficulty });
      if (error) {
        reply?.({ ok: false, error });
        return;
      }
      reply?.({ ok: true, room: publicRoom(room) });
      emitRoom(room);
    });

    onEvent("addBotPlayer", ({ code }, reply) => {
      const room = store.get(code || socket.data.roomCode);
      if (!room || room.code !== socket.data.roomCode || room.hostId !== socket.data.playerId) {
        reply?.({ ok: false, error: "只有房主可以添加 AI 掌柜。" });
        return;
      }
      const result = store.addBotToRoom(room.code);
      if (result.error) { reply?.({ ok: false, error: result.error }); return; }
      reply?.({ ok: true, room: publicRoom(room) });
      emitRoom(room);
    });

    onEvent("removeBotPlayer", ({ code, botId }, reply) => {
      const room = store.get(code || socket.data.roomCode);
      if (!room || room.code !== socket.data.roomCode || room.hostId !== socket.data.playerId) {
        reply?.({ ok: false, error: "只有房主可以移除 AI 掌柜。" });
        return;
      }
      const result = store.removeBotFromRoom(room.code, botId);
      if (result.error) { reply?.({ ok: false, error: result.error }); return; }
      reply?.({ ok: true, room: publicRoom(room) });
      emitRoom(room);
    });

    onEvent("kickPlayer", ({ targetPlayerId }, reply) => {
      const { room, kickedPlayer, error } = store.kickPlayer({
        code: socket.data.roomCode,
        hostId: socket.data.playerId,
        targetPlayerId,
      });
      if (error) { reply?.({ ok: false, error }); return; }
      const kickedSocket = io.sockets.sockets.get(kickedPlayer.socketId);
      if (kickedSocket) {
        kickedSocket.leave(room.code);
        kickedSocket.data.roomCode = null;
        kickedSocket.data.playerId = null;
        kickedSocket.emit("roomKicked", { code: room.code, reason: "你已被房主请离该牌桌。" });
      }
      reply?.({ ok: true, room: publicRoom(room) });
      emitRoom(room);
    });

    onEvent("restartGame", ({ code }, reply) => {
      const room = store.get(code || socket.data.roomCode);
      if (!room || room.code !== socket.data.roomCode || room.hostId !== socket.data.playerId) {
        reply?.({ ok: false, error: "只有房主可以再开一局。" });
        return;
      }
      const error = restartGameInRoom(room);
      if (error) {
        reply?.({ ok: false, error });
        return;
      }
      clearBotTimers(room);
      store.touch(room);
      reply?.({ ok: true, room: publicRoom(room), game: personalGameState(room, socket.data.playerId) });
      emitGameStarted(room);
      scheduleBotActions(room);
    });

    onEvent("startGame", ({ code }, reply) => {
      const room = store.get(code || socket.data.roomCode);
      if (!room) {
        reply?.({ ok: false, error: "房间不存在。" });
        return;
      }
      if (room.hostId !== socket.data.playerId) {
        reply?.({ ok: false, error: "只有房主可以开始游戏。" });
        return;
      }
      if (room.phase !== "waiting") {
        reply?.({ ok: false, error: "游戏已经开始。" });
        return;
      }
      const error = startGameInRoom(room);
      if (error) {
        reply?.({ ok: false, error });
        return;
      }

      store.touch(room);
      reply?.({
        ok: true,
        room: publicRoom(room),
        game: personalGameState(room, socket.data.playerId),
      });
      emitGameStarted(room);
      scheduleBotActions(room);
    });

    onEvent("confirmBuildingDraft", ({ code, kept }, reply) => {
      const room = store.get(code || socket.data.roomCode);
      const playerId = socket.data.playerId;
      const { error, allReady } = confirmBuildingDraftForPlayer(room, playerId, kept);
      if (error) {
        reply?.({ ok: false, error });
        return;
      }

      store.touch(room);
      reply?.({
        ok: true,
        room: publicRoom(room),
        game: personalGameState(room, playerId),
      });
      if (allReady) {
        emitGameState(room);
        scheduleBuildingReveal(room);
      } else {
        emitGameState(room);
      }
      scheduleBotActions(room);
    });

    onEvent("placeShopTile", ({ code, lotId, shopId }, reply) => {
      const room = store.get(code || socket.data.roomCode);
      const playerId = socket.data.playerId;
      const { error } = placeShopTileForPlayer(room, playerId, lotId, shopId);
      if (error) {
        reply?.({ ok: false, error });
        return;
      }

      store.touch(room);
      reply?.({
        ok: true,
        room: publicRoom(room),
        game: personalGameState(room, playerId),
      });
      emitGameState(room);
    });

    onEvent("undoPlaceShop", ({ lotId }, reply) => {
      const room = store.get(socket.data.roomCode);
      const playerId = socket.data.playerId;
      const { error } = undoPlaceShop(room, playerId, lotId);
      if (error) {
        reply?.({ ok: false, error });
        return;
      }
      store.touch(room);
      reply?.({ ok: true, room: publicRoom(room), game: personalGameState(room, playerId) });
      emitGameState(room);
    });

    onEvent("confirmShopPlacement", ({ code }, reply) => {
      const room = store.get(code || socket.data.roomCode);
      const playerId = socket.data.playerId;
      const { error } = confirmShopPlacementForPlayer(room, playerId);
      if (error) {
        reply?.({ ok: false, error });
        return;
      }

      store.touch(room);
      reply?.({
        ok: true,
        room: publicRoom(room),
        game: personalGameState(room, playerId),
      });
      emitGameState(room);
      scheduleBotActions(room);
    });

    onEvent("cancelShopPlacementConfirm", ({ code }, reply) => {
      const room = store.get(code || socket.data.roomCode);
      const playerId = socket.data.playerId;
      const { error } = cancelShopPlacementConfirmForPlayer(room, playerId);
      if (error) {
        reply?.({ ok: false, error });
        return;
      }

      store.touch(room);
      reply?.({
        ok: true,
        room: publicRoom(room),
        game: personalGameState(room, playerId),
      });
      emitGameState(room);
      scheduleBotActions(room);
    });

    onEvent("broadcastShout", ({ kind, lotId, shopId }, reply) => {
      const room = store.get(socket.data.roomCode);
      const player = room.players.find(({ id }) => id === socket.data.playerId);
      if (room.game?.phase !== "shop-draft") {
        reply?.({ ok: false, error: "当前阶段不能喊话。" });
        return;
      }

      let text;
      if (kind === "sell-lot" || kind === "swap-lot") {
        const lots = room.game.ownedLots[player.id] || [];
        const ownedLot = lots.find((id) => id === lotId || String(id) === lotId);
        if (ownedLot === undefined) {
          reply?.({ ok: false, error: "只能喊话交易自己的地块。" });
          return;
        }
        lotId = ownedLot;
        shopId = null;
        text = kind === "sell-lot" ? `出 #${lotId} 地块，欢迎带价来聊` : `用 #${lotId} 换连片地块，来聊聊？`;
      } else if (kind === "sell-shop" || kind === "want-shop") {
        if (typeof shopId !== "string" || !Object.hasOwn(SHOP_BY_ID, shopId)
          || (kind === "sell-shop" && !(room.game.shopDrafts[player.id] || []).some((shop) => shop.id === shopId))) {
          reply?.({ ok: false, error: "请选择有效的商铺牌。" });
          return;
        }
        lotId = null;
        const name = SHOP_BY_ID[shopId].name;
        text = kind === "sell-shop" ? `手上有闲置${name}，换钱或换地` : `求购${name}，价格好商量`;
      } else {
        reply?.({ ok: false, error: "无效的喊话类型。" });
        return;
      }

      const createdAt = Date.now();
      if (createdAt - (player.lastShoutAt ?? -Infinity) < 4000) {
        reply?.({ ok: false, error: "请稍后再喊话。" });
        return;
      }
      player.lastShoutAt = createdAt;
      const shout = { id: randomUUID(), playerId: player.id, playerName: player.name, color: player.color, kind, lotId, shopId, text, createdAt };
      io.to(room.code).emit("tableShout", shout);
      reply?.({ ok: true, shout });
    });

    onEvent("sendQuickReaction", ({ reactionId }, reply) => {
      const room = store.get(socket.data.roomCode);
      const player = room.players.find(({ id }) => id === socket.data.playerId);
      if (!room.game || typeof reactionId !== "string" || !Object.hasOwn(QUICK_REACTIONS, reactionId)) {
        reply?.({ ok: false, error: "当前无法发送该快捷回应。" });
        return;
      }

      const createdAt = Date.now();
      if (createdAt - (player.lastReactionAt ?? -Infinity) < 2000) {
        reply?.({ ok: false, error: "请稍后再发送快捷回应。" });
        return;
      }
      emitPlayerReaction(room, player, reactionId, createdAt);
      reply?.({ ok: true });
    });

    function proposeTrade({ code, targetId, trade, tradeId, reason, counterHistory }, reply) {
      const room = store.get(code || socket.data.roomCode);
      const playerId = socket.data.playerId;
      if (!room?.game || room.code !== socket.data.roomCode) {
        reply?.({ ok: false, error: "房间不存在。" });
        return;
      }
      if (room.phase !== "playing" || room.game.phase === "final") {
        reply?.({ ok: false, error: "现在还不能交易。" });
        return;
      }
      const pending = room.game.pendingTrades || {};
      const drafts = activeCounterDrafts(room.game);
      const previousId = tradeId ?? counterHistory?.tradeId ?? counterHistory?.id;
      const isIncoming = (record) => record?.toId === playerId && record.round === room.game.round;
      const explicit = typeof previousId === "string"
        ? Object.values(pending).find(({ id }) => id === previousId)
          || Object.values(drafts[playerId] || {}).find(({ id }) => id === previousId)
        : undefined;
      if (previousId != null && (!isIncoming(explicit) || (targetId != null && explicit.fromId !== targetId))) {
        reply?.({ ok: false, error: "这笔交易已经失效。" });
        return;
      }
      const target = room.players.find((p) => p.id === (targetId ?? explicit?.fromId));
      if (!target || target.id === playerId) {
        reply?.({ ok: false, error: "请选择有效的交易对象。" });
        return;
      }

      const draft = drafts[playerId]?.[target.id];
      const previous = explicit || (isIncoming(draft) ? draft : Object.values(pending).reverse()
        .find((record) => isIncoming(record) && record.fromId === target.id));
      const busy = busyTradePlayerIds(room.game, { previousId: previous?.id, counterPair: [playerId, target.id] });
      if (busy.has(target.id)) {
        reply?.({ ok: false, error: `${target.name} 正在与其他掌柜交易中，请稍候再试。` });
        return;
      }
      if (busy.has(playerId)) {
        reply?.({ ok: false, error: "你当前正有一笔进行中的交易，请先处理完再发起新交易。" });
        return;
      }
      if (!target.isBot && !target.connected && Date.now() - target.disconnectedAt >= offlineGraceMs) {
        reply?.({ ok: false, error: `${target.name} 暂离，请稍候再试。` });
        return;
      }
      const record = createTradeRecord(room, playerId, target.id, trade, {
        previous, reason: reason ?? trade?.reason, counterHistory,
      });
      if (record.counterRound) record.isCounter = true;
      const error = validateTrade(room, record);
      if (error) {
        reply?.({
          ok: false,
          error,
          room: publicRoom(room),
          game: personalGameState(room, playerId),
        });
        return;
      }

      if (previous) delete pending[previous.id];
      if (draft) delete drafts[playerId][target.id];
      if (drafts[target.id]) delete drafts[target.id][playerId];

      const proposal = publicGameTrade(room, record);
      store.touch(room);

      if (target.isBot) {
        const human = room.players.find((player) => player.id === playerId);
        const decision = evaluateBotTrade(room, record);
        if (!decision.accept) {
          if (decision.counterTrade) {
            const counterRecord = {
              ...createTradeRecord(room, target.id, playerId, decision.counterTrade, {
                previous: record, reason: decision.reason,
              }),
              isCounter: true,
              note: `${target.name}${decision.reason}`,
            };
            if (!validateTrade(room, counterRecord)) {
              room.game.pendingTrades[counterRecord.id] = counterRecord;
              reply?.({ ok: true, proposal, autoCountered: true });
              emitToPlayer(human, "tradeProposal", publicGameTrade(room, counterRecord));
              emitGameState(room);
              return;
            }
          }
          afterBotNegotiation(room, target, human);
          reply?.({ ok: true, proposal, autoRejected: true });
          emitToPlayer(human, "tradeResolved", {
            accepted: false,
            text: `${target.name} ${decision.counterTrade ? "暂时无法提出还价，婉拒了交易。" : decision.reason}`,
            proposal,
          });
          emitGameState(room);
          return;
        }
        const applyError = executeTrade(room, record);
        if (applyError) {
          reply?.({ ok: false, error: applyError });
          emitGameState(room);
          return;
        }
        afterBotNegotiation(room, target, human);
        addGameEvent(room, `交易完成：${proposal.text}`, "trade");
        reply?.({ ok: true, proposal, autoAccepted: true, room: publicRoom(room), game: personalGameState(room, playerId) });
        emitGameState(room);
        io.to(room.code).emit("tradeResolved", {
          accepted: true,
          text: `交易完成：${proposal.text}`,
          proposal,
        });
        return;
      }

      room.game.pendingTrades[record.id] = record;
      emitToPlayer(target, "tradeProposal", proposal);
      reply?.({ ok: true, proposal });
      emitGameState(room);
    }

    onEvent("createTradeProposal", proposeTrade);
    onEvent("proposeTrade", proposeTrade);
    onEvent("counterTrade", proposeTrade);

    onEvent("cancelCounterDraft", ({ tradeId } = {}, reply) => {
      const room = store.get(socket.data.roomCode);
      const playerId = socket.data.playerId;
      if (!room?.game) {
        reply?.({ ok: false, error: "房间不存在。" });
        return;
      }
      const drafts = activeCounterDrafts(room.game);
      const playerDrafts = drafts[playerId] || {};
      if (tradeId != null && !Object.values(playerDrafts).some(({ id }) => id === tradeId)) {
        reply?.({ ok: false, error: "当前没有可取消的还价。" });
        return;
      }
      delete drafts[playerId];
      store.touch(room);
      emitGameState(room);
      reply?.({ ok: true });
    });

    onEvent("cancelTradeProposal", ({ tradeId } = {}, reply) => {
      const room = store.get(socket.data.roomCode);
      const pending = room?.game?.pendingTrades;
      const trade = typeof tradeId === "string" && pending && Object.hasOwn(pending, tradeId) && pending[tradeId];
      if (!trade || trade.fromId !== socket.data.playerId) {
        reply?.({ ok: false, error: "只有发起方可以撤回尚未处理的交易提议。" });
        return;
      }
      delete pending[trade.id];
      const proposal = publicGameTrade(room, trade);
      const target = room.players.find(({ id }) => id === trade.toId);
      emitToPlayer(target, "tradeResolved", {
        accepted: false,
        text: `${proposal.fromName} 撤回了交易提议。`,
        proposal,
      });
      store.touch(room);
      emitGameState(room);
      reply?.({ ok: true });
    });

    onEvent("respondTradeProposal", ({ code, tradeId, accepted, countering }, reply) => {
      const room = store.get(code || socket.data.roomCode);
      const playerId = socket.data.playerId;
      if (!room?.game || room.code !== socket.data.roomCode) {
        reply?.({ ok: false, error: "房间不存在。" });
        return;
      }

      if (room.game.phase === "final") {
        reply?.({ ok: false, error: "本局已结束，不能继续交易。" });
        return;
      }

      const pending = room.game.pendingTrades;
      const trade = typeof tradeId === "string" && pending && Object.hasOwn(pending, tradeId) && pending[tradeId];
      if (!trade || trade.round !== room.game.round || room.game.phase === "income") {
        reply?.({ ok: false, error: "这笔交易已经失效。" });
        return;
      }
      if (trade.toId !== playerId) {
        reply?.({ ok: false, error: "只有交易对象可以处理这笔交易。" });
        return;
      }

      const proposal = publicGameTrade(room, trade);
      const fromPlayer = room.players.find((p) => p.id === trade.fromId);
      delete room.game.pendingTrades[trade.id];

      if (fromPlayer?.isBot) {
        afterBotNegotiation(room, fromPlayer, room.players.find((player) => player.id === playerId));
      }
      if (!accepted) {
        if (countering === true) {
          const drafts = activeCounterDrafts(room.game);
          const incoming = (drafts[playerId] ||= {});
          incoming[trade.fromId] = { ...trade, updatedAt: Date.now() };
        }
        emitToPlayer(fromPlayer, "tradeResolved", {
          accepted: false,
          text: countering === true
            ? `${proposal.toName} 正在提出还价...`
            : `${proposal.toName} 拒绝了交易。`,
          proposal,
        });
        reply?.({ ok: true, room: publicRoom(room), game: personalGameState(room, playerId) });
        emitGameState(room);
        return;
      }

      const error = executeTrade(room, trade);
      if (error) {
        emitToPlayer(fromPlayer, "tradeResolved", {
          accepted: false,
          text: `交易失败：${error}`,
          proposal,
        });
        reply?.({ ok: false, error });
        emitGameState(room);
        return;
      }

      addGameEvent(room, `交易完成：${proposal.text}`, "trade");
      store.touch(room);
      reply?.({ ok: true, room: publicRoom(room), game: personalGameState(room, playerId) });
      emitGameState(room);
      io.to(room.code).emit("tradeResolved", {
        accepted: true,
        text: `交易完成：${proposal.text}`,
        proposal,
      });
    });

    onEvent("agreeNextRound", ({ code }, reply) => {
      const room = store.get(code || socket.data.roomCode);
      const playerId = socket.data.playerId;
      const { error } = agreeNextRoundForPlayer(room, playerId);
      if (error) {
        reply?.({ ok: false, error });
        return;
      }

      store.touch(room);
      reply?.({
        ok: true,
        room: publicRoom(room),
        game: personalGameState(room, playerId),
      });
      emitGameState(room);
      scheduleBotActions(room);
    });

    onEvent("cancelAgreeNextRound", ({ code }, reply) => {
      const room = store.get(code || socket.data.roomCode);
      const playerId = socket.data.playerId;
      const { error } = cancelAgreeNextRoundForPlayer(room, playerId);
      if (error) {
        reply?.({ ok: false, error });
        return;
      }

      store.touch(room);
      reply?.({
        ok: true,
        room: publicRoom(room),
        game: personalGameState(room, playerId),
      });
      emitGameState(room);
      scheduleBotActions(room);
    });

    onEvent("debugAction", ({ code, action, payload }, reply) => {
      const safePayload = payload && typeof payload === "object" ? payload : {};
      const room = store.get(code || socket.data.roomCode);
      const guardError = assertTestHost(socket, room);
      if (guardError) {
        reply?.({ ok: false, error: guardError });
        return;
      }

      const playerId = socket.data.playerId;
      const handlers = {
        audit: () => null,
        fullAudit: () => null,
        fillBots: () => fillRoomWithTestPlayers(room, store, safePayload.count || 4),
        startGame: () => startGameInRoom(room),
        toShopDraft: () => dealShopDraftsNow(room),
        autoKeep: () => autoKeepBuildingDrafts(room),
        placeChain: () => placeTestChain(room, playerId),
        showcaseBoard: () => buildShowcaseBoard(room, playerId),
        settleIncome: () => settleShopDraftNow(room),
        nextRound: () => advanceIncomeNow(room),
        jumpToRound: () => jumpToRound(room, safePayload.round),
        finishGame: () => finishGameNow(room),
      };

      const handler = Object.hasOwn(handlers, action) ? handlers[action] : null;
      if (!handler) {
        reply?.({ ok: false, error: "未知测试指令。" });
        return;
      }

      const error = handler();
      if (error) {
        reply?.({ ok: false, error });
        return;
      }

      updatePlayerStats(room);
      store.touch(room);
      const response = {
        ok: true,
        room: publicRoom(room),
        game: room.game ? personalGameState(room, playerId) : null,
        audit: action === "audit" ? auditRoom(room) : null,
        fullAudit: action === "fullAudit" ? runFullFlowAudit() : null,
      };
      reply?.(response);

      if (action === "startGame" && room.game) {
        emitGameStarted(room);
      } else if (room.game) {
        emitGameState(room);
      } else {
        emitRoom(room);
      }
      scheduleBotActions(room);
    });

    socket.on("disconnect", () => {
      leaveCurrent(socket, true);
    });
  });
}
