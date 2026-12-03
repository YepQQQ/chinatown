import { INITIAL_CASH } from "../shared/constants.js";
import {
  hasShopCards,
  shopCountsToText,
  normalizeTradePayload,
  tradeHasContent,
  tradeSideText,
} from "../shared/rules.js";
import { updatePlayerStats } from "./gameEngine.js";

function hasLots(game, playerId, lotIds) {
  const owned = new Set((game.ownedLots[playerId] || []).map(Number));
  return lotIds.every((lotId) => owned.has(Number(lotId)));
}

function takeShopCards(hand, requestedCounts) {
  const taken = [];
  Object.entries(requestedCounts || {}).forEach(([shopId, count]) => {
    for (let i = 0; i < count; i += 1) {
      const idx = hand.findIndex((shop) => shop.id === shopId);
      if (idx >= 0) taken.push(hand.splice(idx, 1)[0]);
    }
  });
  return taken;
}

function transferLots(room, fromId, toId, lotIds) {
  if (!lotIds.length) return;
  const fromLots = new Set((room.game.ownedLots[fromId] || []).map(Number));
  const toLots = new Set((room.game.ownedLots[toId] || []).map(Number));
  const toPlayer = room.players.find((player) => player.id === toId);

  lotIds.forEach((lotId) => {
    fromLots.delete(lotId);
    toLots.add(lotId);
    if (room.game.placedShops?.[lotId]) {
      room.game.placedShops[lotId].ownerId = toId;
      room.game.placedShops[lotId].ownerName = toPlayer?.name || "玩家";
    }
  });

  room.game.ownedLots[fromId] = [...fromLots].sort((a, b) => a - b);
  room.game.ownedLots[toId] = [...toLots].sort((a, b) => a - b);
}

export function validateTrade(room, trade) {
  const game = room?.game;
  const from = room?.players.find((player) => player.id === trade.fromId);
  const to = room?.players.find((player) => player.id === trade.toId);

  if (!game || !from || !to) return "交易玩家不存在。";
  if (game.incomeSettled || !["building-draft", "shop-draft"].includes(game.phase)) return "当前阶段不能交易。";
  if (trade.round !== undefined && trade.round !== game.round) return "这笔交易已经失效。";
  if (from.id === to.id) return "不能和自己交易。";
  if (!tradeHasContent(trade)) return "交易提议不能为空。";
  if ((from.cash ?? INITIAL_CASH) < trade.offer.cash) return `${from.name} 现金不足（当前 ${from.cash ?? INITIAL_CASH}万）。`;
  if ((to.cash ?? INITIAL_CASH) < trade.request.cash) return `${to.name} 现金不足（当前 ${to.cash ?? INITIAL_CASH}万）。`;
  if (!hasLots(game, from.id, trade.offer.lots)) return `${from.name} 已经没有这些地块。`;
  if (!hasLots(game, to.id, trade.request.lots)) return `${to.name} 已经没有这些地块。`;
  if (!hasShopCards(game.shopDrafts[from.id] || [], trade.offer.shops)) return `${from.name} 手上商铺不足。`;
  if (!hasShopCards(game.shopDrafts[to.id] || [], trade.request.shops)) return `${to.name} 手上商铺不足。`;
  return null;
}

export function applyTrade(room, trade) {
  const error = validateTrade(room, trade);
  if (error) return error;

  const from = room.players.find((player) => player.id === trade.fromId);
  const to = room.players.find((player) => player.id === trade.toId);
  const fromHand = room.game.shopDrafts[from.id] || [];
  const toHand = room.game.shopDrafts[to.id] || [];

  transferLots(room, from.id, to.id, trade.offer.lots);
  transferLots(room, to.id, from.id, trade.request.lots);

  const offeredShops = takeShopCards(fromHand, trade.offer.shops);
  const requestedShops = takeShopCards(toHand, trade.request.shops);
  room.game.shopDrafts[from.id] = [...fromHand, ...requestedShops];
  room.game.shopDrafts[to.id] = [...toHand, ...offeredShops];

  from.cash = (from.cash ?? INITIAL_CASH) - trade.offer.cash + trade.request.cash;
  to.cash = (to.cash ?? INITIAL_CASH) + trade.offer.cash - trade.request.cash;

  updatePlayerStats(room);
  return null;
}

export function formatTradeSummary(offer, request) {
  const formatSide = (side = {}) => [
    ...(side.lots || []).map((lotId) => `#${lotId}`),
    side.cash ? `¥${side.cash}万` : "",
    shopCountsToText(side.shops),
  ].filter(Boolean).join(" + ") || "无";
  return `出 ${formatSide(offer)} 换 ${formatSide(request)}`;
}

export function createTradeRecord(room, fromId, toId, rawTrade, { previous, reason, counterHistory } = {}) {
  const history = previous
    ? [...(previous.history || []), {
      round: previous.counterRound ?? 0,
      fromName: room.players.find((player) => player.id === previous.fromId)?.name || "玩家",
      toName: room.players.find((player) => player.id === previous.toId)?.name || "玩家",
      summary: formatTradeSummary(previous.offer, previous.request),
    }].slice(-4)
    : [];
  const suppliedHistory = Array.isArray(counterHistory) ? counterHistory : counterHistory?.history;
  if (!previous && Array.isArray(suppliedHistory)) {
    for (const entry of suppliedHistory.slice(-4)) {
      if (!Number.isSafeInteger(entry?.round) || entry.round < 0 || entry.round >= Number.MAX_SAFE_INTEGER - 1
        || typeof entry.fromName !== "string" || typeof entry.toName !== "string" || typeof entry.summary !== "string") continue;
      history.push({
        round: entry.round,
        fromName: entry.fromName.slice(0, 40),
        toName: entry.toName.slice(0, 40),
        summary: entry.summary.slice(0, 240),
      });
    }
  }
  const shortReason = typeof reason === "string" ? [...reason.trim()].slice(0, 40).join("") : "";
  room.game.pendingTrades ||= {};
  const id = `T${room.game.tradeSeq || 1}`;
  room.game.tradeSeq = (room.game.tradeSeq || 1) + 1;
  return {
    id,
    fromId,
    toId,
    ...normalizeTradePayload(rawTrade),
    round: room.game.round,
    createdAt: Date.now(),
    counterRound: history.length ? history.at(-1).round + 1 : 0,
    history,
    ...(shortReason ? { reason: shortReason } : {}),
  };
}

export function publicTrade(room, trade) {
  const from = room.players.find((player) => player.id === trade.fromId);
  const to = room.players.find((player) => player.id === trade.toId);
  return {
    id: trade.id,
    fromId: trade.fromId,
    toId: trade.toId,
    fromName: from?.name || "玩家",
    toName: to?.name || "玩家",
    fromColor: from?.color || "red",
    toColor: to?.color || "blue",
    offer: trade.offer,
    request: trade.request,
    counterRound: trade.counterRound ?? 0,
    history: trade.history || [],
    ...(trade.reason ? { reason: trade.reason } : {}),
    ...(trade.isCounter === true ? { isCounter: true } : {}),
    ...(trade.note ? { note: trade.note } : {}),
    text: `${from?.name || "玩家"}出：${tradeSideText(trade.offer)}；换：${tradeSideText(trade.request)}`,
  };
}
