import { getDialectReactionText, PLAYER_PALETTE } from "/shared/constants.js";
import { formatMoney } from "/shared/rules.js";
import { escapeHtml, getFallbackPortrait, getPortraitForPlayer, phaseMeta, state } from "./state.js";

const playersListEl = document.querySelector("#playersList");
const roundLabelEl = document.querySelector("#roundLabel");
const phaseChipEl = document.querySelector("#phaseChip");
const yearLeafTrackEl = document.querySelector("#yearLeafTrack");
const leafSvg = `<svg viewBox="0 0 24 24" aria-hidden="true">
  <path fill="currentColor" d="M13.6 3.2c-4.9 0-8.8 3.8-8.8 8.6 0 2 .7 3.8 1.9 5.2l-2.3 2.3a1.2 1.2 0 1 0 1.7 1.7l2.2-2.2c1.4 1 3.2 1.6 5.1 1.6 4.7 0 8.5-3.4 8.9-7.9-2.2.4-4.1-.9-4.1-2.9 0-1.9 1.6-3.2 3.7-3.1C20.5 4.4 17.3 3.2 13.6 3.2Z"/>
  <path class="year-leaf-vein" d="M7.6 16.4c2-2.4 4.5-4.5 7.4-6.1" fill="none" stroke="#2D8339" stroke-width="1.5" stroke-linecap="round"/>
</svg>`;

const reactions = new Map();
const holdDelay = 360;
const doubleClickDelay = 340;
let lockedPlayerId = null;
let lockedRoomCode = null;
let highlightButton = null;
let highlightName = null;
let pendingInspection = null;
let playerPress = null;

function attachReaction(card, playerId) {
  card.querySelector(".player-reaction")?.remove();
  const reaction = reactions.get(playerId);
  if (!reaction) return;
  const bubble = document.createElement("span");
  bubble.className = "player-reaction";
  bubble.role = "status";
  const text = document.createElement("span");
  text.className = "player-reaction-text";
  text.textContent = reaction.text;
  bubble.append(text);
  bubble.style.animationDelay = `-${Date.now() - reaction.startedAt}ms`;
  card.append(bubble);

  const railBounds = playersListEl.getBoundingClientRect();
  const bubbleBounds = bubble.getBoundingClientRect();
  const left = Math.max(0, railBounds.left);
  const right = Math.min(document.documentElement.clientWidth, railBounds.right);
  const nudge = Math.max(left - bubbleBounds.left, Math.min(0, right - bubbleBounds.right));
  if (nudge) bubble.style.setProperty("--rx-nudge", `${nudge}px`);
}

export function getPlayerAvatarId(playerId) {
  return state.room?.players.find((player) => player.id === playerId)?.avatarId || "a1";
}

export function showPlayerReaction(event) {
  const card = [...playersListEl.children].find((node) => node.dataset.playerId === String(event.playerId));
  if (!card) return;
  clearTimeout(reactions.get(event.playerId)?.timer);
  const timer = setTimeout(() => {
    reactions.delete(event.playerId);
    const current = [...playersListEl.children].find((node) => node.dataset.playerId === String(event.playerId));
    current?.querySelector(".player-reaction")?.remove();
  }, 2800);
  const text = getDialectReactionText(getPlayerAvatarId(event.playerId), event.reactionId, event.text);
  reactions.set(event.playerId, { ...event, text, startedAt: Date.now(), timer });
  attachReaction(card, event.playerId);
}

export function syncHighlightedPlayerCards() {
  const lockedPlayer = lockedRoomCode === state.room?.code
    ? state.room?.players.find((player) => player.id === lockedPlayerId)
    : null;
  if (!lockedPlayer && lockedPlayerId !== null) {
    if (state.highlightedPlayerId === lockedPlayerId) state.highlightedPlayerId = null;
    lockedPlayerId = null;
    lockedRoomCode = null;
  }
  if (lockedPlayer) state.highlightedPlayerId = lockedPlayer.id;
  playersListEl.querySelectorAll(".player-card").forEach((btn) => {
    btn.classList.toggle("is-highlighted",
      state.highlightedPlayerId !== null && btn.dataset.playerId === String(state.highlightedPlayerId));
  });
  if (lockedPlayer && !highlightButton) {
    const controls = document.querySelector("#boardViewport .board-controls");
    if (!controls) return;
    highlightButton = document.createElement("button");
    highlightButton.type = "button";
    highlightButton.className = "board-control board-territory-highlight";
    highlightName = document.createElement("span");
    const clear = document.createElement("span");
    clear.textContent = "· 点此取消";
    highlightButton.append(highlightName, clear);
    highlightButton.addEventListener("click", () => setTerritoryLock(null));
    controls.append(highlightButton);
  }
  if (highlightButton) {
    highlightButton.hidden = !lockedPlayer;
    if (lockedPlayer) {
      highlightName.textContent = `已高亮：${lockedPlayer.name}的领地`;
      highlightButton.style.setProperty("--territory-color", PLAYER_PALETTE[lockedPlayer.color]?.hex || "#b68756");
    }
  }
}

function setTerritoryLock(playerId) {
  lockedPlayerId = lockedPlayerId === playerId ? null : playerId;
  lockedRoomCode = lockedPlayerId === null ? null : state.room?.code;
  state.highlightedPlayerId = lockedPlayerId;
  syncHighlightedPlayerCards();
}

function cancelInspection() {
  clearTimeout(pendingInspection?.timer);
  pendingInspection = null;
}

function cancelPress() {
  clearTimeout(playerPress?.timer);
  playerPress = null;
}

function bindPlayerCard(btn, player, onInspectPlayer) {
  const { id } = player;
  let suppressClick = false;

  const inspect = () => {
    const current = state.room?.players.find((item) => item.id === id);
    if (current) onInspectPlayer(current);
  };
  btn.addEventListener("click", (event) => {
    if (event.detail === 0) {
      cancelInspection();
      inspect();
      return;
    }
    if (suppressClick) {
      suppressClick = false;
      event.preventDefault();
      return;
    }
    const roomCode = state.room?.code;
    if (pendingInspection?.id === id && pendingInspection.roomCode === roomCode) {
      cancelInspection();
      setTerritoryLock(id);
      return;
    }
    cancelInspection();
    const phase = state.game?.phase;
    pendingInspection = {
      id, roomCode,
      timer: setTimeout(() => {
        pendingInspection = null;
        if (state.screen === "game" && roomCode === state.room?.code && phase === state.game?.phase) inspect();
      }, doubleClickDelay),
    };
  });

  btn.addEventListener("pointerdown", (event) => {
    cancelPress();
    if (event.button !== 0 || !event.isPrimary) return;
    suppressClick = false;
    playerPress = {
      btn, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      timer: setTimeout(() => {
        if (!btn.isConnected) return;
        suppressClick = true;
        cancelInspection();
        setTerritoryLock(id);
      }, holdDelay),
    };
  });
  const isCurrentPress = (event) => playerPress?.btn === btn && playerPress.pointerId === event.pointerId;
  btn.addEventListener("pointermove", (event) => {
    if (isCurrentPress(event) && Math.hypot(event.clientX - playerPress.x, event.clientY - playerPress.y) > 10) {
      suppressClick = true;
      cancelPress();
    }
  });
  btn.addEventListener("pointerup", (event) => {
    if (isCurrentPress(event)) cancelPress();
  });
  btn.addEventListener("pointercancel", (event) => {
    if (isCurrentPress(event)) {
      suppressClick = true;
      cancelPress();
    }
  });
  btn.addEventListener("contextmenu", (event) => event.preventDefault());
  btn.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse" && lockedPlayerId === null) {
      state.highlightedPlayerId = id;
      syncHighlightedPlayerCards();
    }
  });
  btn.addEventListener("pointerleave", (event) => {
    if (isCurrentPress(event)) cancelPress();
    if (event.pointerType === "mouse" && lockedPlayerId === null && state.highlightedPlayerId === id &&
        document.querySelector("#infoModal")?.getAttribute("aria-hidden") === "true") {
      state.highlightedPlayerId = null;
      syncHighlightedPlayerCards();
    }
  });
}

let railSignature;

export function renderPlayersRail({ onInspectPlayer }) {
  const players = state.room?.players || [];
  const game = state.game;
  const round = game?.round || 1;
  const nextSignature = JSON.stringify([
    state.room?.code, state.playerId, round, game?.phase, game?.cash, game?.playerShopCounts,
    game?.readyPlayerIds, game?.phase === "income" ? game.incomeRows : null,
    players.map(({ id, name, color, avatarId, connected, cash, stats }) =>
      [id, name, color, avatarId, connected, cash, stats]),
  ]);
  if (nextSignature === railSignature) return;
  railSignature = nextSignature;
  roundLabelEl.textContent = `第 ${round} / 6 年`;
  if (phaseChipEl && game) {
    phaseChipEl.textContent = ({ "building-draft": "选地阶段", "building-reveal": "发铺阶段", "shop-draft": "开店时间", income: "分红时间", final: "最终排名" })[game.phase] || phaseMeta(game.phase).chip;
  }
  if (yearLeafTrackEl) {
    yearLeafTrackEl.innerHTML = Array.from({ length: 6 }, (_, i) => `<span class="year-leaf${i < round ? " is-filled" : ""}">${leafSvg}</span>`).join("");
    yearLeafTrackEl.setAttribute("aria-label", `第 ${round} 年，共 6 年`);
  }

  cancelPress();
  playersListEl.innerHTML = "";
  players.forEach((player, index) => {
    const isSelf = player.id === state.playerId;
    const cash = isSelf && game ? game.cash : (player.cash ?? 5);
    const handCount = game?.playerShopCounts?.[player.id] ?? 0;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "player-card";
    btn.dataset.playerId = player.id;
    btn.dataset.color = player.color;
    btn.style.setProperty("--p-color", PLAYER_PALETTE[player.color]?.hex || "#b68756");
    if (isSelf) btn.classList.add("is-self");
    if (player.connected === false) btn.classList.add("is-offline");

    const portraitUrl = getPortraitForPlayer(player, index);
    const selfSuffix = isSelf ? "·我" : "";

    // Show clean phase-aware badge (offline / ready / hand+lots summary)
    let badgeText = `${handCount}牌`;
    let isReadyBadge = false;
    if (player.connected === false) {
      badgeText = "离线";
    } else if (game?.phase === "income") {
      const earned = (game.incomeRows || [])
        .filter((r) => r.playerId === player.id)
        .reduce((s, r) => s + r.income, 0);
      badgeText = `+${formatMoney(earned)}`;
      isReadyBadge = earned > 0;
    } else if (player.stats) {
      badgeText = player.stats.replace(" 地块 · ", "地·").replace(" 商铺", "铺");
    }

    btn.innerHTML = `
      <span class="player-avatar" style="background-image:url('${portraitUrl}'),url('${getFallbackPortrait(index)}')"></span>
      <span class="player-meta">
        <span class="player-name">${escapeHtml(player.name)}${selfSuffix}</span>
        <span class="player-cash-row">
          <svg class="cash-coin" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.5" fill="#E8B03C" stroke="#AB751F" stroke-width="1.5"/><circle cx="10" cy="10" r="5.8" fill="none" stroke="#FFE5A0" stroke-width="1"/><path d="M7 8h6M10 6v8M7 11h6" stroke="#FFF5CF" stroke-width="1.3" stroke-linecap="round"/></svg><span class="player-cash">¥${formatMoney(cash)}</span>
          <span class="player-badge${isReadyBadge ? " is-ready" : ""}">${escapeHtml(badgeText)}</span>
        </span>
      </span>
    `;

    if (player.connected !== false && ["building-draft", "shop-draft", "income"].includes(game?.phase)) {
      const ready = (game.readyPlayerIds || []).includes(player.id);
      const status = document.createElement("span");
      status.className = `player-status-pill ${ready ? "is-ready" : "is-thinking"}`;
      status.title = ready ? "已就绪" : "思考中";
      status.setAttribute("aria-label", status.title);
      btn.appendChild(status);
    }

    bindPlayerCard(btn, player, onInspectPlayer);
    playersListEl.appendChild(btn);
  });
  players.forEach((player, index) => attachReaction(playersListEl.children[index], player.id));
  syncHighlightedPlayerCards();
}
