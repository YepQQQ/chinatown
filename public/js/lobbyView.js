import { AVATAR_BY_ID, PLAYER_AVATARS, PLAYER_COLORS, PLAYER_PALETTE } from "/shared/constants.js";
import { escapeHtml, getFallbackPortrait, getPortraitForPlayer, getPreferredProfile, getSelfPlayer, isHost, state } from "./state.js";

const waitingRoomCodeEl = document.querySelector("#waitingRoomCode");
const waitingPlayersEl = document.querySelector("#waitingPlayers");
const waitingStatusEl = document.querySelector("#waitingStatus");
const startGameButton = document.querySelector("#startGameButton");

export function renderProfileOptions(container, profile = getPreferredProfile(), lockedColors = new Set(), lockedAvatars = new Set()) {
  const focused = container.contains(document.activeElement) ? document.activeElement : null;
  const avatars = PLAYER_AVATARS.map(({ id, name, dialect, description, portrait }, index) => {
    const locked = lockedAvatars.has(id);
    const label = `${name} · ${dialect} · ${locked ? "真人玩家已选用" : description}`;
    return `
      <button type="button" class="avatar-pick-btn" data-avatar-id="${id}" aria-pressed="${profile.avatarId === id}"
        aria-label="${label}" title="${label}" ${locked ? "disabled" : ""}
        style="background-image:url('${portrait}'),url('${getFallbackPortrait(index)}')"></button>
    `;
  }).join("");
  const colors = PLAYER_COLORS.map((color) => {
    const { hex, label } = PLAYER_PALETTE[color];
    const locked = lockedColors.has(color);
    const description = locked ? `${label}（真人玩家已选用）` : label;
    return `
      <button type="button" class="color-pick-btn" data-profile-color="${color}"
        aria-pressed="${profile.color === color}" aria-label="${description}" title="${description}"
        ${locked ? "disabled" : ""} style="--swatch:${hex}"></button>
    `;
  }).join("");
  container.style.setProperty("--profile-color", PLAYER_PALETTE[profile.color]?.hex || PLAYER_PALETTE.red.hex);
  container.innerHTML = `
    <div class="profile-avatars" role="group" aria-label="掌柜头像">${avatars}</div>
    <div class="profile-colors" role="group" aria-label="代表色">${colors}</div>
  `;
  if (focused?.dataset.avatarId) {
    container.querySelector(`[data-avatar-id="${focused.dataset.avatarId}"]`)?.focus({ preventScroll: true });
  } else if (focused?.dataset.profileColor) {
    container.querySelector(`[data-profile-color="${focused.dataset.profileColor}"]`)?.focus({ preventScroll: true });
  }
}

export function renderProfilePreview(nickname) {
  const profile = getPreferredProfile();
  const color = PLAYER_PALETTE[profile.color];
  const { name, dialect } = AVATAR_BY_ID[profile.avatarId];
  document.querySelector("#profilePreviewPortrait").src = getPortraitForPlayer(profile);
  document.querySelector("#profilePreviewName").textContent = nickname.trim() || "新掌柜";
  const badge = document.querySelector("#profilePreviewColor");
  badge.textContent = `${name} · ${dialect} · ${color.label}`;
  badge.closest(".merchant-preview").style.setProperty("--merchant-color", color.hex);
}

const emptySeatShops = ["tea", "dimsum", "florist", "jewelry"];

export function renderWaitingRoom() {
  const room = state.room;
  if (!room) return;
  const canManageSeats = isHost() && room.phase === "waiting";

  waitingRoomCodeEl.textContent = room.code || "----";
  waitingPlayersEl.innerHTML = "";

  const maxSeats = 4;
  for (let i = 0; i < maxSeats; i += 1) {
    const player = room.players[i];
    const card = document.createElement("div");
    if (!player) {
      card.className = "seat-card is-empty";
      card.innerHTML = `
        <img class="seat-shop" src="/assets/ac_v1/shops/${emptySeatShops[i]}.webp" alt="" />
        <div class="seat-name">${canManageSeats ? "空席" : "等待入座"}</div>
        ${canManageSeats ? '<button class="seat-action add-bot-button" type="button">+ 添加 AI</button>' : '<span class="seat-role">空位</span>'}
      `;
    } else {
      const portrait = getPortraitForPlayer(player, i);
      const isRoomHost = player.id === room.hostId;
      const isSelf = player.id === state.playerId;
      let seatAction = "";
      if (canManageSeats && !isSelf) {
        const id = escapeHtml(player.id);
        const name = escapeHtml(player.name);
        seatAction = player.isBot
          ? `<button class="seat-action remove-bot-button" type="button" data-bot-id="${id}" aria-label="移除 ${name}">移除 AI</button>`
          : `<button class="seat-action kick-player-button" type="button" data-player-id="${id}" aria-label="请离 ${name}">请离</button>`;
      }
      card.className = "seat-card";
      card.dataset.color = player.color;
      card.style.setProperty("--seat-ring", PLAYER_PALETTE[player.color]?.hex || "#b68756");
      if (player.isBot) card.classList.add("is-bot");
      if (isSelf) card.classList.add("is-self");
      card.innerHTML = `
        ${isRoomHost ? '<img class="seat-crown" src="/assets/ac_v1/props/crown_badge.webp" alt="" />' : ""}
        <div class="seat-avatar" style="background-image:url('${portrait}'),url('${getFallbackPortrait(i)}')"></div>
        <div class="seat-name">${escapeHtml(player.name)}</div>
        <span class="seat-role${isRoomHost ? " is-host" : ""}">
          ${isRoomHost ? "房主" : (player.isBot ? (player.aiPersonalityLabel ? `AI · ${escapeHtml(player.aiPersonalityLabel)}` : "AI 掌柜") : "真人玩家")}${isSelf ? " · 我" : ""}
        </span>
        ${seatAction}
      `;
    }
    waitingPlayersEl.appendChild(card);
  }

  const self = getSelfPlayer();
  if (self) {
    const lockedColors = new Set(room.players.filter((p) => !p.isBot && p.id !== self.id).map((p) => p.color));
    const lockedAvatars = new Set(room.players.filter((p) => !p.isBot && p.id !== self.id).map((p) => p.avatarId));
    renderProfileOptions(document.querySelector("#waitingProfileOptions"), self, lockedColors, lockedAvatars);
  }

  const difficulty = document.querySelector("#aiDifficulty");
  difficulty.hidden = !isHost();
  for (const button of difficulty.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.difficulty === (room.aiDifficulty || "standard")));
  }

  const count = room.players.length;
  const canStart = isHost() && [3, 4].includes(count);
  startGameButton.disabled = !canStart;
  startGameButton.textContent = canStart ? `开始 ${count} 人对局` : "开始游戏";

  if (count < 3) {
    waitingStatusEl.textContent = `当前 ${count}/4 人，可邀请朋友或添加 ${3 - count} 位 AI 掌柜开局。`;
  } else if (isHost()) {
    waitingStatusEl.textContent = `已就位 ${count} 人，房主现在可以直接点击开始游戏！`;
  } else {
    waitingStatusEl.textContent = `已就位 ${count} 人，等待房主点击开始游戏...`;
  }
}
