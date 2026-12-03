import { isTestMode } from "./state.js";

let socket = null;
const pendingTrades = new Set();

function tradeRequestKey(event, payload) {
  if (event === "createTradeProposal") return JSON.stringify([event, payload.code, payload.targetId]);
  if (event === "respondTradeProposal") return JSON.stringify([event, payload.code, payload.tradeId]);
  return null;
}

export function connectSocket(handlers = {}) {
  if (typeof window.io !== "function") return null;
  socket = window.io({
    auth: { testMode: isTestMode ? "1" : "0" },
  });

  let connectedBefore = false;
  const showReconnecting = () => handlers.onConnectionStatus?.("网络波动，正在自动重连…");
  socket.on("disconnect", showReconnecting);
  socket.on("connect_error", showReconnecting);
  socket.on("connect", async () => {
    const connectionId = socket.id;
    const reconnecting = connectedBefore;
    connectedBefore = true;
    const synced = await handlers.onConnect?.();
    if (socket.id === connectionId) {
      handlers.onConnectionStatus?.(null);
      if (reconnecting && synced) handlers.onReconnected?.();
    }
  });
  socket.on("roomState", (room) => handlers.onRoomState?.(room));
  socket.on("roomKicked", (payload) => handlers.onRoomKicked?.(payload));
  socket.on("gameStarted", (payload) => handlers.onGameStarted?.(payload));
  socket.on("gameState", (payload) => handlers.onGameState?.(payload));
  socket.on("tradeProposal", (proposal) => handlers.onTradeProposal?.(proposal));
  socket.on("tradeResolved", (result) => handlers.onTradeResolved?.(result));

  return socket;
}

export function emitAck(event, payload) {
  if (!socket?.connected) {
    return Promise.resolve({ ok: false, error: "连接已断开，请等待重新连接。" });
  }
  const key = tradeRequestKey(event, payload);
  if (key && pendingTrades.has(key)) {
    return Promise.resolve({ ok: false, error: "上一笔交易仍待服务器确认，请勿重复提交。" });
  }
  if (key) pendingTrades.add(key);

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      // Keep the lock until a late acknowledgement confirms the outcome.
      resolve({ ok: false, error: key ? "交易结果尚未确认，请勿重复提交。" : "服务器响应超时。" });
    }, 10000);
    const acknowledge = (reply) => {
      clearTimeout(timer);
      if (key) pendingTrades.delete(key);
      resolve(reply || { ok: true });
    };
    if (payload === undefined) socket.emit(event, acknowledge);
    else socket.emit(event, payload, acknowledge);
  });
}

export async function fetchNetworkInfo() {
  try {
    const res = await fetch("/api/network-info");
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}
