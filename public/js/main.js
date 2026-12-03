import { SHOP_BY_ID, SHOP_TYPES } from "/shared/constants.js";
import { renderQrToSvg } from "./qrCode.js";
import { initAudio, playVoiceLine, triggerHaptic as playHapticCue } from "./audio.js";
import {
  applyBoardZoom,
  clearDragPreview,
  dropShopAt,
  initBoardStructure,
  locateLotOnBoard,
  playSfx,
  previewDragAt,
  renderBoardState,
  resetBoardZoom,
  playIncomePayoutFx,
  triggerDealDeedsAnimation,
  triggerDealShopsAnimation,
  triggerInvalidShake,
  triggerRevealLotsAnimation,
} from "./boardView.js";
import { initDockInteractions, renderDock, setActiveDockTab, setDockExpanded, setPandaTipExpanded } from "./dockView.js";
import {
  closeInfoModal,
  initInfoModal,
  openAuditResultModal,
  openFinalRankingModal,
  openIncomeSettlementModal,
  openPayoutCardModal,
  openPlayerInspectorModal,
  openRulesAndLogModal,
  refreshInfoModalIfOpen,
} from "./infoModals.js";
import { renderProfileOptions, renderProfilePreview, renderWaitingRoom } from "./lobbyView.js";
import { tradeSideText } from "/shared/rules.js";
import { connectSocket, emitAck, fetchNetworkInfo } from "./network.js";
import {
  getPlayerAvatarId,
  isTerritoryLocked,
  renderPlayersRail,
  setTerritoryLock,
  showPlayerReaction,
  syncHighlightedPlayerCards,
} from "./playersView.js";
import {
  escapeHtml,
  getOwnedLotMap,
  getPreferredProfile,
  getSelfPlayer,
  isHost,
  isTestMode,
  randomFallbackName,
  readSession,
  resetClientGameState,
  savePreferredProfile,
  saveSession,
  setTestModeEnabled,
  state,
} from "./state.js";
import { initTestTools } from "./testTools.js";
import {
  closeTradeModal,
  initTradeModal,
  markResumeComposerAfterIncoming,
  openIncomingTradeModal,
  openTradeComposer,
  refreshTradeComposerIfOpen,
  syncIncomingTrades,
  syncTradeCounterClock,
  resumeTradeComposer,
  suspendTradeComposer,
  updateCounterCountdownUI,
} from "./tradeModal.js";

const screens = {
  title: document.querySelector("#titleScreen"),
  home: document.querySelector("#homeScreen"),
  waiting: document.querySelector("#waitingScreen"),
  game: document.querySelector("#gameScreen"),
};

const nicknameInput = document.querySelector("#nicknameInput");
const homeErrorEl = document.querySelector("#homeError");
const lanUrlTextEl = document.querySelector("#lanUrlText");
const joinModalEl = document.querySelector("#joinModal");
const roomCodeInput = document.querySelector("#roomCodeInput");
const joinErrorEl = document.querySelector("#joinError");
const tableToastEl = document.querySelector("#tableToast");
const lotPopoverEl = document.querySelector("#lotPopover");
const gameMenuEl = document.querySelector("#gameMenu");
const phaseBannerEl = document.querySelector("#phaseBanner");
const phaseBannerKickerEl = document.querySelector("#phaseBannerKicker");
const phaseBannerTitleEl = document.querySelector("#phaseBannerTitle");
const menuButtonEl = document.querySelector("#menuButton");
const testToolsEl = document.querySelector("#testTools");
const testPanelEl = document.querySelector("#testPanel");
const closeTestPanelBtn = document.querySelector("#closeTestPanel");
const createRoomBtn = document.querySelector("#createRoomButton");
const openJoinRoomBtn = document.querySelector("#openJoinRoomButton");
const quickTestStartBtn = document.querySelector("#quickTestStartButton");
const infoModalEl = document.querySelector("#infoModal");
const waitingStatusEl = document.querySelector("#waitingStatus");
const homeProfileOptions = document.querySelector("#homeProfileOptions");
const waitingProfileOptions = document.querySelector("#waitingProfileOptions");
const incomingTradePeekBar = document.querySelector("#incomingTradePeekBar");
const incomingTradePeekSummary = document.querySelector("#incomingTradePeekSummary");
const tradeMapPickBar = document.querySelector("#tradeMapPickBar");
const tradeMapPickCount = document.querySelector("#tradeMapPickCount");
const playBodyEl = document.querySelector(".ac-play-body");
const roomStatusBanner = document.querySelector("#connectionNotice") || document.createElement("div");
roomStatusBanner.id = "connectionNotice";
roomStatusBanner.className = "room-status-banner";
roomStatusBanner.setAttribute("role", "status");
roomStatusBanner.hidden = true;
screens.home.parentElement.append(roomStatusBanner);

const inviteCode = new URLSearchParams(location.search).get("room")?.trim().toUpperCase();
const savedSeatKey = "chinatownActiveSeat";
const savedNameKey = "chinatownNickname";
const qrModal = document.querySelector("#qrJoinModal");
let networkInfo = null;

function storedValue(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function storeValue(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Session storage still covers reloads in the current tab.
  }
}

function readActiveSeat() {
  const current = readSession();
  if (current?.code && current.playerId && current.token) return current;
  try {
    const saved = JSON.parse(storedValue(savedSeatKey));
    if (saved?.expiresAt > Date.now() && saved.roomCode && saved.playerId && saved.reconnectToken) {
      return { code: saved.roomCode, playerId: saved.playerId, token: saved.reconnectToken };
    }
  } catch {
    return null;
  }
  return null;
}

function clearActiveSeat() {
  resetClientGameState();
  storeValue(savedSeatKey, null);
}

function showLanding() {
  if (!/^[A-Z0-9]{4}$/.test(inviteCode || "")) {
    showScreen("title");
    return;
  }
  showScreen("home");
  roomCodeInput.value = inviteCode;
  if (storedValue(savedNameKey)) openJoinDialog();
  else homeErrorEl.textContent = `已填写房间号 ${inviteCode}，确认掌柜名片后点「加入房间」。`;
}

function openJoinDialog() {
  joinErrorEl.textContent = "";
  joinModalEl.setAttribute("aria-hidden", "false");
  const target = roomCodeInput.value ? document.querySelector("#joinRoomButton") : roomCodeInput;
  requestAnimationFrame(() => target.focus());
}

function waitingInviteUrl(code) {
  const host = location.hostname;
  const isLocal = host === "localhost" || host === "[::1]" || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
    || /\.local$/i.test(host);
  const lan = networkInfo?.preferredLan || networkInfo?.lan?.[0];
  const base = isLocal && lan ? lan : location.origin;
  const url = new URL("/", base);
  url.searchParams.set("room", code);
  return url.href;
}

let toastTimer = null;
let phaseBannerTimer = null;
let dockReceiveTimer = null;
let incomeModalTimer;
let roomStatusTimer;
let screenWakeLock;
let wakeLockRequest;

function showRoomStatus(message, tone = "waiting", durationMs = 0) {
  clearTimeout(roomStatusTimer);
  roomStatusBanner.dataset.tone = tone;
  roomStatusBanner.hidden = !message;
  roomStatusBanner.textContent = message || "";
  if (message && durationMs) roomStatusTimer = setTimeout(() => showRoomStatus(null), durationMs);
}

function triggerHaptic(pattern) {
  try {
    if (document.visibilityState === "visible") navigator.vibrate?.(pattern);
  } catch {
    // Vibration is optional and may be blocked by the browser.
  }
}

function shouldKeepScreenAwake() {
  return document.visibilityState === "visible" && ["waiting", "game"].includes(state.screen);
}

async function syncWakeLock() {
  try {
    if (!shouldKeepScreenAwake()) {
      const lock = screenWakeLock;
      screenWakeLock = null;
      wakeLockRequest = null;
      if (lock && !lock.released) await lock.release();
      return;
    }
    if (wakeLockRequest || (screenWakeLock && !screenWakeLock.released)) return;
    const request = navigator.wakeLock?.request("screen");
    if (!request) return;
    wakeLockRequest = request;
    try {
      const lock = await request;
      if (wakeLockRequest === request && shouldKeepScreenAwake()) screenWakeLock = lock;
      else if (!lock.released) await lock.release();
    } finally {
      if (wakeLockRequest === request) wakeLockRequest = null;
    }
  } catch {
    // The document may become ineligible while the browser handles the request.
  }
}

function hidePhaseBanner() {
  clearTimeout(phaseBannerTimer);
  if (!phaseBannerEl) return;
  phaseBannerEl.classList.remove("is-showing");
  phaseBannerEl.hidden = true;
}

function showPhaseBanner(kicker, title, durationMs = 1050) {
  if (!phaseBannerEl) return;
  hidePhaseBanner();
  phaseBannerKickerEl.textContent = kicker;
  phaseBannerTitleEl.textContent = title;
  phaseBannerEl.style.setProperty("--phase-banner-duration", `${durationMs}ms`);
  phaseBannerEl.hidden = false;
  // Restart the entrance when two server updates arrive close together.
  void phaseBannerEl.offsetWidth;
  phaseBannerEl.classList.add("is-showing");
  phaseBannerTimer = setTimeout(hidePhaseBanner, durationMs);
}

function newlyAddedCards(previous = [], current = []) {
  const remaining = new Map();
  previous.forEach((card) => remaining.set(card, (remaining.get(card) || 0) + 1));
  return current.filter((card) => {
    const count = remaining.get(card) || 0;
    if (!count) return true;
    remaining.set(card, count - 1);
    return false;
  });
}

function pulseShopPocket(phaseKey) {
  clearTimeout(dockReceiveTimer);
  dockReceiveTimer = setTimeout(() => {
    if (state.lastPhaseKey !== phaseKey) return;
    const handle = document.querySelector("#dockToggleButton");
    if (!handle) return;
    handle.classList.remove("is-receiving");
    void handle.offsetWidth;
    handle.classList.add("is-receiving");
    dockReceiveTimer = setTimeout(() => handle.classList.remove("is-receiving"), 320);
  }, 700);
}

function clearHighlightedPlayer() {
  state.highlightedPlayerId = null;
  syncHighlightedPlayerCards();
}

function syncViewportResize() {
  requestAnimationFrame(() => applyBoardZoom());
}

function showScreen(name) {
  const screenChanged = state.screen !== name;
  if (name !== "game") {
    setTalkOpen(false);
    shoutBanner.hidden = true;
    currentShout = null;
    guideStep = 0;
  }
  if (name !== "waiting") {
    document.querySelector("#waitingProfileDialog").close();
    qrModal.close();
  }
  if (name !== "game") hidePhaseBanner();
  if (gameMenuEl) gameMenuEl.hidden = true;
  menuButtonEl?.setAttribute("aria-expanded", "false");
  if (state.screen === "game" && name !== "game") setPandaTipExpanded(false);
  if (isTestMode) {
    const testSlot = screens[name].querySelector("[data-test-tools-slot]");
    if (testToolsEl.parentElement !== testSlot) {
      if (testToolsEl.parentElement.matches("[data-test-tools-slot]")) {
        testToolsEl.parentElement.hidden = true;
      }
      closeTestPanelBtn.click();
      testSlot.append(testToolsEl);
      testSlot.hidden = false;
    }
  }
  state.screen = name;
  Object.entries(screens).forEach(([key, el]) => {
    el.classList.toggle("is-active", key === name);
  });
  if (screenChanged) syncWakeLock();
  if (name === "game") {
    requestAnimationFrame(() => applyBoardZoom());
  }
}

function showToast(message, durationMs = 2400) {
  if (!message) return;
  clearTimeout(toastTimer);
  tableToastEl.textContent = message;
  tableToastEl.hidden = false;
  toastTimer = setTimeout(() => {
    tableToastEl.hidden = true;
  }, durationMs);
}

function hideLotPopover() {
  if (lotPopoverEl) lotPopoverEl.hidden = true;
}

function showOwnedOrOpponentLotPopover({ lotId, owner, screenX, screenY, undo = false }) {
  if (!lotPopoverEl || !owner) return;
  const shop = state.game?.placedShops?.[lotId];
  const cap = shop?.size || SHOP_BY_ID[shop?.id]?.size;
  const label = shop ? `#${lotId} ${owner.name}·${shop.name}${cap ? `(满${cap})` : ""}` : `#${lotId} ${owner.name}空地`;
  lotPopoverEl.innerHTML = `
    <span>${escapeHtml(label)}</span>
    ${undo
      ? `<button type="button" class="lot-popover-btn" data-pop-undo="${lotId}">收回手牌</button>`
      : `<button type="button" class="lot-popover-btn" data-pop-trade="${escapeHtml(owner.playerId)}" data-pop-lot="${lotId}">向 TA 谈判</button>`}
  `;
  const vp = document.querySelector("#boardViewport");
  const w = vp?.clientWidth || 640;
  lotPopoverEl.style.left = `${Math.max(100, Math.min(w - 100, screenX))}px`;
  lotPopoverEl.style.top = `${Math.max(52, screenY)}px`;
  lotPopoverEl.hidden = false;
}

function openIncomeModalWithHandlers() {
  openIncomeSettlementModal({
    onAgreeNextRound: handleAgreeNextRound,
    onCancelAgreeNextRound: handleCancelAgreeNextRound,
  });
}

const guideKey = "chinatown_guide_v1_done";
const guideText = document.querySelector("#pandaTipText");
const skipGuide = document.querySelector("#skipPandaGuide");
const guideSteps = [
  "新手引导 1/3：优先挑彼此相连的地块，以后容易连成高收入大片！",
  "新手引导 2/3：点下方商铺再点你的空地就能开店，摆错也能点地块收回哦",
  "新手引导 3/3：想凑满级大店？点下方「交易」或右下气泡喊一嗓子找邻桌换地！",
];
let guideStep = 0;
let guideRoom;
let guideDone = storedValue(guideKey) === "1";
let normalTip = guideText.textContent;

function finishGuide() {
  guideDone = true;
  storeValue(guideKey, "1");
}

skipGuide.addEventListener("click", (event) => {
  event.stopPropagation();
  finishGuide();
  guideStep = 0;
  skipGuide.hidden = true;
  guideText.textContent = normalTip;
  setPandaTipExpanded(false);
  document.querySelector("#pandaTipToggle").focus();
});

function renderPandaGuide() {
  const game = state.game;
  const previous = guideStep;
  if (guideRoom !== state.room.code || game.round !== 1) guideStep = 0;
  guideRoom = state.room.code;
  if (!guideDone && game.round === 1) {
    if (["deed-draft", "building-draft"].includes(game.phase)) guideStep = 1;
    if (game.phase === "shop-draft") {
      if (game.shopCards?.length) guideStep = 2;
      if (game.placedThisRoundLots?.some((lotId) => game.placedShops?.[lotId]?.ownerId === state.playerId)) {
        guideStep = 3;
        finishGuide();
      }
    }
  }
  const visible = (guideStep === 1 && ["deed-draft", "building-draft"].includes(game.phase))
    || (guideStep >= 2 && game.phase === "shop-draft");
  skipGuide.hidden = !visible;
  if (visible) {
    guideText.textContent = guideSteps[guideStep - 1];
    if (previous !== guideStep) setPandaTipExpanded(true);
  }
}

const tableTalk = document.querySelector("#tableTalk");
const talkToggle = document.querySelector("#tableTalkToggle");
const talkPanel = document.querySelector("#tableTalkPanel");
const shoutForm = document.querySelector("#tableShoutForm");
const shoutKind = document.querySelector("#tableShoutKind");
const shoutAsset = document.querySelector("#tableShoutAsset");
const shoutBanner = document.querySelector("#tableShout");
const shoutTrade = document.querySelector("#tableShoutTrade");
let currentShout;
let shoutTimer;

function setTalkOpen(open) {
  talkPanel.hidden = !open;
  talkToggle.setAttribute("aria-expanded", String(open));
  if (open) renderTableTalk();
}

function renderTableTalk() {
  tableTalk.hidden = !state.game;
  shoutForm.hidden = state.game?.phase !== "shop-draft";
  if (tableTalk.hidden || state.tradeMapPick.active) {
    setTalkOpen(false);
  }
  if (talkPanel.hidden || shoutForm.hidden) return;
  const kind = shoutKind.value;
  const heldShops = new Set(state.game.shopCards?.map(({ id }) => id));
  const choices = kind.endsWith("-lot")
    ? (state.game.ownLotIds || []).map((id) => [id, `#${id} 地块`])
    : SHOP_TYPES.filter(({ id }) => kind === "want-shop" || heldShops.has(id)).map(({ id, name, size }) => [id, `${name}（满${size}）`]);
  const previous = shoutAsset.value;
  shoutAsset.replaceChildren(...choices.map(([id, label]) => new Option(label, id)));
  if (choices.some(([id]) => String(id) === previous)) shoutAsset.value = previous;
  if (!choices.length) shoutAsset.add(new Option("暂无可选筹码", ""));
  shoutForm.querySelector("button").disabled = !choices.length;
}

async function sendTableMessage(event, payload) {
  setTalkOpen(false);
  talkToggle.focus();
  const reply = await emitAck(event, payload);
  if (!reply?.ok) showToast(reply?.error || "发言发送失败。");
}

function showTableShout(shout) {
  if (state.screen !== "game") return;
  playVoiceLine(getPlayerAvatarId(shout.playerId), shout.kind);
  clearTimeout(shoutTimer);
  currentShout = shout;
  document.querySelector("#tableShoutText").textContent = `${shout.playerName}：${shout.text}`;
  shoutTrade.hidden = shout.playerId === state.playerId;
  shoutBanner.hidden = false;
  shoutTimer = setTimeout(() => {
    shoutBanner.hidden = true;
    currentShout = null;
  }, 7000);
}

talkToggle.addEventListener("click", () => setTalkOpen(talkPanel.hidden));
document.addEventListener("click", (event) => {
  if (!tableTalk.contains(event.target)) setTalkOpen(false);
});
tableTalk.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !talkPanel.hidden) {
    setTalkOpen(false);
    talkToggle.focus();
  }
});
talkPanel.addEventListener("click", (event) => {
  const reactionId = event.target.closest("[data-reaction]")?.dataset.reaction;
  if (reactionId) sendTableMessage("sendQuickReaction", { reactionId });
});
shoutKind.addEventListener("change", renderTableTalk);
shoutForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (state.game?.phase !== "shop-draft" || !shoutAsset.value) return;
  const kind = shoutKind.value;
  const asset = kind.endsWith("-lot") ? { lotId: Number(shoutAsset.value) } : { shopId: shoutAsset.value };
  sendTableMessage("broadcastShout", { kind, ...asset });
});
shoutTrade.addEventListener("click", () => {
  if (!currentShout || state.tradeMapPick.active || state.incomingTrade || !state.game
      || ["income", "final"].includes(state.game.phase)) return;
  const { playerId, lotId, shopId, kind } = currentShout;
  if (!state.room.players.some(({ id }) => id === playerId)) return;
  openTradeComposer(playerId, lotId, shopId ? { id: shopId, offer: kind === "want-shop" } : null);
});

function renderDockWithHandlers() {
  guideText.textContent = normalTip;
  renderDock({
    onToggleDeed: handleToggleDeed,
    onLocateLot: locateLotOnBoard,
    onSelectShop: handleSelectShop,
    onOpenIncomeLedger: openIncomeModalWithHandlers,
    onOpenFinalModal: () => openFinalRankingModal({ onReturnHome: handleLeaveToHome, onRestart: handleRestartGame }),
  });
  normalTip = guideText.textContent;
  renderPandaGuide();
}

function syncView({ room, game } = {}) {
  const previousGame = state.game;
  const prevPublicLotIds = new Set((previousGame?.publicLots || []).map((lot) => Number(lot.lotId)));
  const prevShopCards = previousGame?.shopCards || [];
  if (room) state.room = room;
  if (game !== undefined) state.game = game;
  if (state.game?.phase !== "income" || previousGame?.round !== state.game.round || state.room?.phase === "waiting") {
    clearTimeout(incomeModalTimer);
  }
  saveSession();
  if (state.room?.code && state.playerId && state.token) {
    storeValue(savedSeatKey, JSON.stringify({
      roomCode: state.room.code,
      reconnectToken: state.token,
      playerId: state.playerId,
      expiresAt: Date.now() + 4 * 60 * 60 * 1000,
    }));
    const player = getSelfPlayer();
    if (player?.name) storeValue(savedNameKey, player.name);
  }

  if (!state.room) {
    showScreen("home");
    return;
  }

  if (state.room.phase === "waiting" || !state.game) {
    showScreen("waiting");
    renderWaitingRoom();
    return;
  }

  if (previousGame?.phase === "final" && state.game.phase !== "final") {
    state.finalModalShown = false;
    state.lastPhaseKey = "";
  }
  if (["income", "final"].includes(state.game.phase)) {
    syncIncomingTrades([]);
    if (previousGame?.phase !== state.game.phase) closeTradeModal();
  }
  const counterId = state.tradeDraft.previousTradeId;
  if (state.tradeMapPick.active && counterId && previousGame?.activeCounterTradeId === counterId
      && state.game.activeCounterTradeId !== counterId) {
    endTradeMapPick();
    closeTradeModal({ cancelCounter: false });
  }
  const nextPhaseKey = `${state.game.round}:${state.game.phase}`;
  let phaseAnimation = null;
  if (nextPhaseKey !== state.lastPhaseKey) {
    hidePhaseBanner();
    clearTimeout(dockReceiveTimer);
    closeInfoModal();
    clearHighlightedPlayer();
    state.lastPhaseKey = nextPhaseKey;
    hideLotPopover();
    setDockExpanded(false);
    if (["building-reveal", "income", "final"].includes(state.game.phase)) {
      endTradeMapPick();
    }
    if (state.game.phase === "building-draft") {
      if (!state.game.buildingConfirmed) triggerHaptic([18]);
      showPhaseBanner(`第 ${state.game.round} / 6 年`, "发地契 · 选留地块");
      phaseAnimation = () => triggerDealDeedsAnimation(state.game.buildingCards || []);
      state.selectedDeedKeeps = new Set(state.game.keptBuildingIds || []);
      state.selectedShopId = null;
      state.activeDockTab = "deeds";
    } else if (state.game.phase === "building-reveal") {
      const newlyClaimedLotIds = (state.game.publicLots || [])
        .map((lot) => Number(lot.lotId))
        .filter((lotId) => !prevPublicLotIds.has(lotId));
      showPhaseBanner(`第 ${state.game.round} / 6 年`, "地块归属揭晓");
      phaseAnimation = () => triggerRevealLotsAnimation(newlyClaimedLotIds);
      state.selectedDeedKeeps = new Set();
    } else if (state.game.phase === "shop-draft") {
      const currentCards = state.game.shopCards || [];
      const addedCards = newlyAddedCards(prevShopCards, currentCards);
      const drawCount = state.game.shopTileDrawCount || currentCards.length;
      const newlyDealtShops = addedCards.length ? addedCards : currentCards.slice(-drawCount);
      showPhaseBanner(`第 ${state.game.round} / 6 年`, "本年商铺已发放");
      phaseAnimation = () => {
        triggerDealShopsAnimation(newlyDealtShops);
        if (newlyDealtShops.length) pulseShopPocket(nextPhaseKey);
      };
      state.activeDockTab = "shops";
    } else if (state.game.phase === "income") {
      state.selectedShopId = null;
      state.activeDockTab = "deeds";
      phaseAnimation = () => {
        playIncomePayoutFx(state.game.lastIncomeRows ?? state.game.incomeRows);
        playSfx("coinCascade");
        playHapticCue("coinCascade");
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          openIncomeModalWithHandlers();
        } else {
          incomeModalTimer = setTimeout(() => {
            if (state.screen === "game" && `${state.game?.round}:${state.game?.phase}` === nextPhaseKey) {
              openIncomeModalWithHandlers();
            }
          }, 820);
        }
      };
    } else if (state.game.phase === "final" && !state.finalModalShown) {
      closeTradeModal();
      endTradeMapPick();
      state.finalModalShown = true;
      playSfx("victory");
      openFinalRankingModal({ onReturnHome: handleLeaveToHome, onRestart: handleRestartGame });
    }
  }

  if (state.screen !== "game") showScreen("game");
  renderPlayersRail({
    onInspectPlayer: (player) => {
      if (state.tradeMapPick.active) return;
      state.highlightedPlayerId = player.id;
      syncHighlightedPlayerCards();
      openPlayerInspectorModal(player, {
        onTradeWith: (targetId) => openTradeComposer(targetId),
        isTerritoryHighlighted: isTerritoryLocked,
        onToggleTerritoryHighlight: (targetId) => setTerritoryLock(targetId),
      });
    },
  });
  syncTradeCounterClock(state.game);
  if (state.tradeMapPick.active && state.tradeDraft.previousTradeId
      && state.game?.activeCounterTradeId !== state.tradeDraft.previousTradeId) {
    endTradeMapPick({ reopen: false });
    closeTradeModal({ cancelCounter: false, resumeComposer: false });
    showToast("还价已超时，议价锁已释放");
  }
  renderBoardState();
  renderTableTalk();
  renderDockWithHandlers();
  renderTradeMapPickBar();
  if (!["income", "final"].includes(state.game.phase)) {
    const pending = game?.pendingIncomingTrades;
    if (pending?.some((trade) => !state.incomingTradeQueue.some(({ id }) => id === trade.id))) {
      triggerHaptic([18]);
    }
    syncIncomingTrades(pending);
  }
  refreshTradeComposerIfOpen();
  refreshInfoModalIfOpen();
  phaseAnimation?.();
}

function handleToggleDeed(lotId) {
  const game = state.game;
  if (!game || game.phase !== "building-draft" || game.buildingConfirmed) return;
  if (!(game.buildingCards || []).includes(lotId)) return;

  if (state.selectedDeedKeeps.has(lotId)) {
    state.selectedDeedKeeps.delete(lotId);
  } else {
    if (state.selectedDeedKeeps.size >= game.buildingKeepCount) {
      triggerInvalidShake(lotId, `最多留 ${game.buildingKeepCount} 块`);
      showToast(`本年最多保留 ${game.buildingKeepCount} 块地，请先取消一块。`);
      return;
    }
    state.selectedDeedKeeps.add(lotId);
  }
  playSfx("deed");
  playHapticCue("deed");
  renderBoardState();
  renderDockWithHandlers();
}

function handleSelectShop(shopId, forceSelect = false) {
  if (state.game?.phase !== "shop-draft" || state.game?.shopPlacementConfirmed) return;
  state.selectedShopId = forceSelect
    ? shopId
    : (state.selectedShopId === shopId ? null : shopId);
  playSfx("clack");
  renderBoardState();
  renderDockWithHandlers();
}

async function placeShopOnLot(lotId, shopId) {
  const game = state.game;
  if (!game || game.phase !== "shop-draft" || game.shopPlacementConfirmed || !shopId) return;
  const isOwn = (game.ownLotIds || []).includes(lotId);
  const hasShop = Boolean(game.placedShops?.[lotId]);
  if (!isOwn) {
    triggerInvalidShake(lotId, "需先拥有地块");
    showToast("只能把商铺开在自己名下的地块上。");
    return;
  }
  if (hasShop) {
    triggerInvalidShake(lotId, "此处已有店");
    showToast("这块地上已经开店了。");
    return;
  }

  const reply = await emitAck("placeShopTile", {
    code: state.room.code,
    lotId,
    shopId,
  });
  if (!reply?.ok) {
    triggerInvalidShake(lotId, "开店失败");
    showToast(reply?.error || "开店失败。");
    return;
  }
  syncView({ room: reply.room, game: reply.game });
}

function syncTradeMapMode() {
  if (!playBodyEl) return;
  const mode = state.incomingTradePeek.active && state.incomingTrade
    ? "peek"
    : state.tradeMapPick.active
      ? "pick"
      : "";
  if (mode) playBodyEl.dataset.tradeMapMode = mode;
  else delete playBodyEl.dataset.tradeMapMode;
}

function renderIncomingTradePeekBar() {
  const proposal = state.incomingTrade;
  const visible = Boolean(proposal && state.incomingTradePeek.active);
  incomingTradePeekBar.hidden = !visible;
  if (!visible) incomingTradePeekBar.classList.remove("is-expanded");
  incomingTradePeekSummary.textContent = visible
    ? `${proposal.fromName}：${tradeSideText(proposal.offer)} ⇄ ${tradeSideText(proposal.request)}`
    : "";
  syncTradeMapMode();
}

function renderTradeMapPickBar() {
  tradeMapPickBar.hidden = !state.tradeMapPick.active;
  if (state.tradeMapPick.active) {
    const { offerLots, requestLots } = state.tradeDraft;
    tradeMapPickCount.textContent = `我方 ${offerLots.size} · 对方 ${requestLots.size}`;
  }
  syncTradeMapMode();
  updateCounterCountdownUI();
}

function beginTradeMapPick() {
  hideLotPopover();
  setDockExpanded(false);
  state.tradeMapPick = {
    active: true,
    previousDraft: {
      ...state.tradeDraft,
      offerLots: new Set(state.tradeDraft.offerLots),
      requestLots: new Set(state.tradeDraft.requestLots),
    },
    previousTitle: state.tradeComposerTitle,
  };
  suspendTradeComposer();
  renderTradeMapPickBar();
  renderBoardState();
}

function endTradeMapPick({ reopen = false, cancel = false } = {}) {
  if (!state.tradeMapPick.active) return;
  if (cancel) {
    state.tradeDraft = state.tradeMapPick.previousDraft;
    state.tradeComposerTitle = state.tradeMapPick.previousTitle;
  }
  state.tradeMapPick = { active: false };
  renderTradeMapPickBar();
  renderBoardState();
  if (reopen) resumeTradeComposer();
}

function pickTradeLot(lotId) {
  const owner = getOwnedLotMap().get(lotId);
  const draft = state.tradeDraft;

  if (!owner) {
    showToast("无主空地不可交易");
  } else if (owner.playerId === state.playerId || owner.playerId === draft.targetId) {
    const lots = owner.playerId === state.playerId ? draft.offerLots : draft.requestLots;
    if (lots.has(lotId)) lots.delete(lotId);
    else lots.add(lotId);
  } else if (state.game?.busyTradePlayerIds?.includes(owner.playerId)) {
    showToast(`${owner.name} 正在与其他掌柜交易中，请稍候再试。`);
  } else if (!draft.previousTradeId && !draft.requestLots.size
      && !Object.keys(draft.requestShops).length && draft.requestCash === 0) {
    draft.targetId = owner.playerId;
    draft.requestLots.add(lotId);
    state.tradeComposerTitle = "发起商业谈判";
    showToast(`已切换谈判对象为 ${owner.name}`);
  } else {
    showToast(`这块地属于 ${owner.name}，可先回谈判台切换对象`);
  }

  playSfx("clack");
  renderTradeMapPickBar();
  renderBoardState();
}

function canUndoShop(lotId) {
  const game = state.game;
  return game?.phase === "shop-draft" && !game.shopPlacementConfirmed
    && game.ownLotIds?.includes(lotId) && game.placedThisRoundLots?.includes(lotId);
}

async function handleLotClick(lotId, _districtId, pos = {}) {
  const game = state.game;
  if (!game) return;
  hideLotPopover();

  if (state.tradeMapPick.active && game.phase !== "final") {
    pickTradeLot(Number(lotId));
    return;
  }

  if (game.phase === "building-draft" && !game.buildingConfirmed) {
    if ((game.buildingCards || []).includes(lotId)) {
      handleToggleDeed(lotId);
      return;
    }
  }

  if (canUndoShop(lotId)) {
    playSfx("clack");
    showOwnedOrOpponentLotPopover({
      lotId, owner: getOwnedLotMap().get(lotId), undo: true,
      screenX: pos.screenX ?? 320, screenY: pos.screenY ?? 180,
    });
    return;
  }

  if (game.phase === "shop-draft" && !game.shopPlacementConfirmed && state.selectedShopId) {
    const isOwn = (game.ownLotIds || []).includes(lotId);
    if (isOwn) {
      await placeShopOnLot(lotId, state.selectedShopId);
      return;
    }
  }

  // Clicking an opponent's owned lot offers a direct 1-tap trade shortcut
  const owner = getOwnedLotMap().get(lotId);
  if (owner && owner.playerId !== state.playerId && game.phase !== "final") {
    playSfx("clack");
    showOwnedOrOpponentLotPopover({
      lotId,
      owner,
      screenX: pos.screenX ?? 320,
      screenY: pos.screenY ?? 180,
    });
    return;
  }

  if (game.phase === "shop-draft" && !game.shopPlacementConfirmed && state.selectedShopId) {
    triggerInvalidShake(lotId, "先拿下地块");
    showToast("只能把商铺开在自己名下的空地上。");
    return;
  }

  locateLotOnBoard(lotId);
}

async function handlePrimaryAction() {
  const game = state.game;
  if (!game || !state.room) return;
  hideLotPopover();

  if (game.phase === "building-draft" && !game.buildingConfirmed) {
    const kept = [...state.selectedDeedKeeps].sort((a, b) => a - b);
    const reply = await emitAck("confirmBuildingDraft", {
      code: state.room.code,
      kept,
    });
    if (!reply?.ok) {
      showToast(reply?.error || "确认选地失败。");
      return;
    }
    setDockExpanded(false);
    playSfx("place");
    syncView({ room: reply.room, game: reply.game });
    return;
  }

  if (game.phase === "shop-draft") {
    if (game.shopPlacementConfirmed) {
      const reply = await emitAck("cancelShopPlacementConfirm", { code: state.room.code });
      if (!reply?.ok) {
        showToast(reply?.error || "取消确认失败。");
        return;
      }
      playSfx("clack");
      showToast("已取消确认，可继续谈判或开店");
      syncView({ room: reply.room, game: reply.game });
      return;
    }
    const reply = await emitAck("confirmShopPlacement", { code: state.room.code });
    if (!reply?.ok) {
      showToast(reply?.error || "确认完成失败。");
      return;
    }
    state.selectedShopId = null;
    setDockExpanded(false);
    playSfx("clack");
    syncView({ room: reply.room, game: reply.game });
    return;
  }

  if (game.phase === "income") {
    if (game.nextRoundConfirmed) {
      await handleCancelAgreeNextRound();
    } else {
      await handleAgreeNextRound();
    }
    return;
  }

  if (game.phase === "final") {
    openFinalRankingModal({ onReturnHome: handleLeaveToHome, onRestart: handleRestartGame });
  }
}

async function handleAgreeNextRound() {
  if (!state.room?.code) return;
  const reply = await emitAck("agreeNextRound", { code: state.room.code });
  if (!reply?.ok) {
    showToast(reply?.error || "确认进入下一年失败。");
    return;
  }
  playSfx("clack");
  syncView({ room: reply.room, game: reply.game });
}

async function handleCancelAgreeNextRound() {
  if (!state.room?.code) return;
  const reply = await emitAck("cancelAgreeNextRound", { code: state.room.code });
  if (!reply?.ok) {
    showToast(reply?.error || "取消确认失败。");
    return;
  }
  playSfx("clack");
  syncView({ room: reply.room, game: reply.game });
}

async function handleLeaveToHome() {
  if (state.room?.code) await emitAck("leaveRoom");
  returnToHome();
}

function returnToHome(message) {
  clearTimeout(incomeModalTimer);
  hidePhaseBanner();
  clearTimeout(dockReceiveTimer);
  hideLotPopover();
  setDockExpanded(false);
  closeTradeModal({ cancelCounter: false, resumeComposer: false });
  closeInfoModal();
  resetBoardZoom();
  endTradeMapPick();
  syncTradeCounterClock(null);
  syncTradeMapMode();
  clearActiveSeat();
  renderProfileOptions(homeProfileOptions);
  renderProfilePreview(nicknameInput.value);
  syncHighlightedPlayerCards();
  homeErrorEl.textContent = "";
  showScreen("home");
  showRoomStatus(message, "waiting", 4200);
}

async function handleRestartGame() {
  const code = state.room?.code;
  if (!code || !isHost() || state.game?.phase !== "final") return { ok: false };
  const reply = await emitAck("restartGame", { code });
  if (reply.ok && state.room?.code === code && state.game?.phase === "final") {
    syncView({ room: reply.room, game: reply.game });
  }
  return reply;
}

async function startRoom(code) {
  const reply = await emitAck("startGame", { code });
  if (reply.ok) syncView({ room: reply.room, game: reply.game });
  return reply;
}

async function createRoom({ quickStart = false } = {}) {
  if (createRoomBtn.disabled || (quickStart && !isTestMode)) return;
  homeErrorEl.textContent = "";
  createRoomBtn.disabled = openJoinRoomBtn.disabled = quickTestStartBtn.disabled = true;
  if (quickStart) quickTestStartBtn.textContent = "正在开局…";
  try {
    const created = await emitAck("createRoom", { nickname: nicknameInput.value.trim(), ...getPreferredProfile() });
    if (!created.ok) {
      homeErrorEl.textContent = created.error || "创建房间失败。";
      return;
    }
    state.playerId = created.selfId;
    state.token = created.token;
    if (!quickStart) {
      syncView({ room: created.room, game: null });
      return;
    }

    const { code } = created.room;
    const filled = await emitAck("debugAction", { code, action: "fillBots", payload: { count: 4 } });
    const started = filled.ok ? await startRoom(code) : filled;
    if (!started.ok) {
      syncView({ room: filled.room || created.room, game: null });
      document.querySelector("#waitingStatus").textContent = started.error || "测试开局失败。";
    }
  } finally {
    createRoomBtn.disabled = openJoinRoomBtn.disabled = quickTestStartBtn.disabled = false;
    if (quickStart) quickTestStartBtn.textContent = "单人测试开局";
  }
}

function profileChangeFromClick(event) {
  const button = event.target.closest("[data-avatar-id], [data-profile-color]");
  if (!button || button.disabled || button.getAttribute("aria-pressed") === "true") return null;
  return button.dataset.avatarId
    ? { avatarId: button.dataset.avatarId }
    : { color: button.dataset.profileColor };
}

function bindZoomGuards() {
  let lastTouchEnd = -Infinity;
  let multiTouch = false;
  const preventGesture = (event) => event.preventDefault();
  for (const name of ["gesturestart", "gesturechange", "gestureend"]) {
    document.addEventListener(name, preventGesture, { passive: false });
  }
  document.addEventListener("touchstart", (event) => {
    if (event.touches.length > 1) {
      multiTouch = true;
      lastTouchEnd = -Infinity;
    }
  }, { passive: true });
  document.addEventListener("touchcancel", (event) => {
    if (event.touches.length === 0) multiTouch = false;
    lastTouchEnd = -Infinity;
  }, { passive: true });
  document.addEventListener("touchmove", (event) => {
    if (event.touches.length > 1) event.preventDefault();
  }, { passive: false });
  document.addEventListener("dblclick", preventGesture);
  document.addEventListener("touchend", (event) => {
    if (event.touches.length !== 0) return;
    if (multiTouch || event.changedTouches.length !== 1) {
      multiTouch = false;
      return;
    }
    const now = performance.now();
    const isDoubleTap = now - lastTouchEnd <= 320;
    lastTouchEnd = now;
    const control = event.target.closest?.(
      'button, input, textarea, select, [role="button"], .trade-chip, .deed-chip, .shop-chip, .avatar-pick-btn, .color-pick-btn, .ac-brand, canvas',
    );
    if (isDoubleTap && !control) event.preventDefault();
  }, { passive: false });
}

function bindEvents() {
  menuButtonEl?.addEventListener("click", () => {
    gameMenuEl.hidden = !gameMenuEl.hidden;
    menuButtonEl.setAttribute("aria-expanded", String(!gameMenuEl.hidden));
  });
  document.addEventListener("pointerdown", (event) => {
    if (gameMenuEl && !gameMenuEl.hidden && !event.target.closest("#gameMenu, #menuButton")) {
      gameMenuEl.hidden = true;
      menuButtonEl?.setAttribute("aria-expanded", "false");
    }
    if (isTestMode && testPanelEl.classList.contains("is-open") && !testToolsEl.contains(event.target)) {
      closeTestPanelBtn.click();
    }
  });
  nicknameInput.value = storedValue(savedNameKey) || randomFallbackName();
  const updateProfilePreview = () => renderProfilePreview(nicknameInput.value);
  nicknameInput.addEventListener("input", updateProfilePreview);
  updateProfilePreview();
  renderProfileOptions(homeProfileOptions);
  homeProfileOptions.addEventListener("click", (event) => {
    const change = profileChangeFromClick(event);
    if (!change) return;
    if (change.avatarId) playVoiceLine(change.avatarId, "lets-talk");
    savePreferredProfile({ ...getPreferredProfile(), ...change });
    renderProfileOptions(homeProfileOptions);
    updateProfilePreview();
  });
  waitingProfileOptions.addEventListener("click", async (event) => {
    const change = profileChangeFromClick(event);
    const code = state.room?.code;
    if (!change || !code || state.room.phase !== "waiting") return;
    if (change.avatarId) playVoiceLine(change.avatarId, "lets-talk");
    const reply = await emitAck("updatePlayerProfile", { code, ...change });
    if (state.room?.code !== code || state.room.phase !== "waiting") return;
    if (!reply.ok) {
      waitingStatusEl.textContent = reply.error || "更换头像或颜色失败。";
      return;
    }
    syncView({ room: reply.room });
    const player = getSelfPlayer();
    if (player) savePreferredProfile(player);
  });

  document.querySelector("#randomNameButton").addEventListener("click", () => {
    nicknameInput.value = randomFallbackName([nicknameInput.value.trim()]);
    updateProfilePreview();
  });

  document.querySelector("#enterGameButton").addEventListener("click", () => {
    showScreen("home");
    document.querySelector("#backTitleButton").focus();
  });
  document.querySelector("#backTitleButton").addEventListener("click", () => {
    showScreen("title");
    document.querySelector("#enterGameButton").focus();
  });
  document.querySelector("#titleRulesButton").addEventListener("click", () => openRulesAndLogModal("rules"));
  document.querySelector("#openWaitingProfile").addEventListener("click", () => {
    document.querySelector("#waitingProfileDialog").showModal();
  });

  document.querySelector("#openConnectionInfo").addEventListener("click", () => {
    document.querySelector("#connectionInfo").showModal();
  });
  document.querySelector("#waitingBackButton").addEventListener("click", handleLeaveToHome);

  createRoomBtn.addEventListener("click", () => createRoom());
  quickTestStartBtn.addEventListener("click", () => createRoom({ quickStart: true }));

  openJoinRoomBtn.addEventListener("click", openJoinDialog);

  document.querySelector("#openQrJoin").addEventListener("click", () => {
    const code = state.room?.code;
    if (!code) return;
    const link = waitingInviteUrl(code);
    document.querySelector("#qrJoinCode").textContent = code;
    document.querySelector("#qrJoinLink").value = link;
    const status = document.querySelector("#qrJoinStatus");
    try {
      document.querySelector("#qrJoinImage").innerHTML = renderQrToSvg(link, 245);
      status.textContent = "";
    } catch {
      document.querySelector("#qrJoinImage").replaceChildren();
      status.textContent = "请复制链接发给朋友。";
    }
    qrModal.showModal();
  });
  document.querySelector("#copyQrJoin").addEventListener("click", async () => {
    const field = document.querySelector("#qrJoinLink");
    const status = document.querySelector("#qrJoinStatus");
    try {
      await navigator.clipboard.writeText(field.value);
      status.textContent = "已复制链接。";
    } catch {
      field.focus();
      field.select();
      status.textContent = document.execCommand("copy") ? "已复制链接。" : "长按链接可手动复制。";
    }
  });

  document.querySelector("#aiDifficulty").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-difficulty]");
    if (!button || !isHost() || button.getAttribute("aria-pressed") === "true") return;
    const roomCode = state.room.code;
    const buttons = [...button.parentElement.querySelectorAll("button")];
    buttons.forEach((control) => { control.disabled = true; });
    try {
      const reply = await emitAck("setAiDifficulty", { difficulty: button.dataset.difficulty });
      if (state.room?.code !== roomCode || state.room.phase !== "waiting") return;
      if (reply?.room) syncView({ room: reply.room });
      if (!reply?.ok) waitingStatusEl.textContent = reply?.error || "无法切换 AI 风格。";
    } finally {
      buttons.forEach((control) => { control.disabled = false; });
    }
  });

  document.querySelectorAll("[data-close-modal='joinModal']").forEach((btn) => {
    btn.addEventListener("click", () => joinModalEl.setAttribute("aria-hidden", "true"));
  });

  document.querySelector("#joinRoomButton").addEventListener("click", async () => {
    joinErrorEl.textContent = "";
    const code = roomCodeInput.value.trim().toUpperCase();
    if (!code) {
      joinErrorEl.textContent = "请输入 4 位房间号。";
      return;
    }
    const reply = await emitAck("joinRoom", { nickname: nicknameInput.value.trim(), code, ...getPreferredProfile() });
    if (!reply?.ok) {
      joinErrorEl.textContent = reply?.error || "加入房间失败。";
      return;
    }
    joinModalEl.setAttribute("aria-hidden", "true");
    state.playerId = reply.selfId;
    state.token = reply.token;
    syncView({ room: reply.room, game: null });
  });

  document.querySelector("#copyCodeButton").addEventListener("click", async () => {
    const code = state.room?.code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      document.querySelector("#waitingStatus").textContent = `已复制房间号 ${code}，发给朋友即可加入！`;
    } catch {
      document.querySelector("#waitingStatus").textContent = `房间号：${code}（请手动发给朋友）`;
    }
  });

  document.querySelector("#backHomeButton").addEventListener("click", handleLeaveToHome);
  document.querySelector("#leaveGameButton").addEventListener("click", handleLeaveToHome);

  const toggleTestBtn = document.querySelector("#toggleTestModeButton");
  if (toggleTestBtn) {
    toggleTestBtn.textContent = isTestMode ? "关闭测试模式" : "开启测试模式";
    toggleTestBtn.addEventListener("click", () => setTestModeEnabled(!isTestMode));
  }

  document.querySelector("#startGameButton").addEventListener("click", async () => {
    if (!state.room?.code) return;
    const reply = await startRoom(state.room.code);
    if (!reply.ok) {
      document.querySelector("#waitingStatus").textContent = reply?.error || "无法开始游戏。";
    }
  });

  document.querySelector("#waitingPlayers").addEventListener("click", async (event) => {
    if (!isHost() || state.room?.phase !== "waiting") return;
    const { code } = state.room;
    const kickButton = event.target.closest(".kick-player-button");
    const removeButton = event.target.closest(".remove-bot-button");
    const addSeat = event.target.closest(".add-bot-button");
    if (!kickButton && !removeButton && !addSeat) return;
    const reply = kickButton
      ? await emitAck("kickPlayer", { code, targetPlayerId: kickButton.dataset.playerId })
      : await emitAck(removeButton ? "removeBotPlayer" : "addBotPlayer", { code, botId: removeButton?.dataset.botId });
    if (state.room?.code !== code || state.room.phase !== "waiting") return;
    if (!reply?.ok) {
      const message = reply?.error || "调整座位失败。";
      waitingStatusEl.textContent = message;
      showToast(message);
    } else {
      syncView({ room: reply.room });
    }
  });
  document.querySelector("#infoButton").addEventListener("click", () => {
    openRulesAndLogModal("rules");
  });
  document.querySelector("#payoutCardButton").addEventListener("click", openPayoutCardModal);

  incomingTradePeekSummary.addEventListener("click", () => {
    if (!incomingTradePeekBar.hidden) incomingTradePeekBar.classList.toggle("is-expanded");
  });
  document.querySelector("#resumeIncomingTrade").addEventListener("click", () => {
    if (state.incomingTradePeek.active && state.incomingTrade) openIncomingTradeModal(state.incomingTrade);
  });
  const openTrade = () => {
    if (state.tradeMapPick.active || state.incomingTrade) return;
    hideLotPopover();
    setDockExpanded(false);
    openTradeComposer();
  };
  document.querySelector("#finishTradeMapPick").addEventListener("click", () => endTradeMapPick({ reopen: true }));
  document.querySelector("#cancelTradeMapPick").addEventListener("click", () => endTradeMapPick({ reopen: true, cancel: true }));
  document.querySelector("#startTradeButton").addEventListener("click", openTrade);
  document.querySelector("#drawerTradeButton").addEventListener("click", openTrade);

  document.querySelector("#primaryActionButton").addEventListener("click", handlePrimaryAction);
  document.querySelector("#drawerPrimaryButton").addEventListener("click", handlePrimaryAction);

  document.querySelectorAll(".dock-tab").forEach((tab) => {
    tab.addEventListener("click", () => setActiveDockTab(tab.dataset.tab));
  });

  lotPopoverEl?.addEventListener("click", async (e) => {
    const undo = e.target.closest("[data-pop-undo]");
    if (undo) {
      const lotId = Number(undo.dataset.popUndo);
      hideLotPopover();
      if (!canUndoShop(lotId)) return;
      const roomCode = state.room.code;
      const reply = await emitAck("undoPlaceShop", { lotId });
      if (state.room?.code !== roomCode) return;
      if (reply?.ok) {
        playSfx("undo");
        playHapticCue("undo");
        if (reply.room || reply.game) syncView({ room: reply.room, game: reply.game });
      } else showToast(reply?.error || "无法收回商铺。");
      return;
    }
    const btn = e.target.closest("[data-pop-trade]");
    if (!btn) return;
    hideLotPopover();
    openTradeComposer(btn.dataset.popTrade, Number(btn.dataset.popLot));
  });

  window.addEventListener("resize", syncViewportResize);
  window.addEventListener("orientationchange", syncViewportResize);
  window.visualViewport?.addEventListener("resize", syncViewportResize);
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (isTestMode) closeTestPanelBtn.click();
      if (gameMenuEl) gameMenuEl.hidden = true;
      menuButtonEl?.setAttribute("aria-expanded", "false");
      hideLotPopover();
      setDockExpanded(false);
      resetBoardZoom();
      closeInfoModal();
      if (state.tradeMapPick.active) endTradeMapPick({ reopen: true, cancel: true });
      else if (!state.incomingTrade) closeTradeModal();
    }
  });
}

async function bootstrap() {
  bindZoomGuards();
  initBoardStructure({
    onLotClick: handleLotClick,
    onDropShop: (lotId, shopId) => {
      if (!state.tradeMapPick.active) return placeShopOnLot(lotId, shopId);
    },
    onDismissPopover: hideLotPopover,
  });
  initDockInteractions({
    onSelectShop: handleSelectShop,
    onDragPreview: previewDragAt,
    onDragDrop: dropShopAt,
    onDragCancel: clearDragPreview,
  });
  initInfoModal();
  new MutationObserver(() => {
    if (infoModalEl.getAttribute("aria-hidden") === "true") clearHighlightedPlayer();
  }).observe(infoModalEl, { attributes: true, attributeFilter: ["aria-hidden"] });
  initTradeModal({
    onMapPick: beginTradeMapPick,
    onLocateLot: (lotId) => locateLotOnBoard(lotId),
    onCounterExpired: () => showToast("还价已超时，议价锁已释放"),
    onIncomingTradePeekChange: () => {
      if (state.incomingTradePeek.active) {
        resetBoardZoom();
        hideLotPopover();
        setDockExpanded(false);
      }
      renderIncomingTradePeekBar();
      renderBoardState();
    },
    onSubmitTrade: async ({ targetId, trade, counterHistory }) => {
      const reply = await emitAck("createTradeProposal", {
        code: state.room.code,
        targetId,
        trade,
        ...(counterHistory ? { counterHistory } : {}),
      });
      if (reply?.ok && reply.autoAccepted && reply.room) {
        syncView({ room: reply.room, game: reply.game });
        showPhaseBanner("自由谈判", "交易达成！", 900);
      } else if (reply?.ok && reply.autoCountered) {
        playSfx("abacus");
        showToast("对方正在还价，请查看新报价");
      } else if (reply?.ok && !reply.autoRejected) {
        playSfx("abacus");
        showToast("交易提议已发出，等待对方回应...");
      }
      return reply;
    },
    onCounterTrade: async (proposal) => {
      const code = state.room.code;
      const reply = await emitAck("respondTradeProposal", {
        code,
        tradeId: proposal.id,
        accepted: false,
        countering: true,
      });
      if (reply?.room && state.room?.code === code) syncView({ room: reply.room, game: reply.game });
      return reply;
    },
    onCancelCounterDraft: async (tradeId) => {
      if (!state.room?.code) return;
      const reply = await emitAck("cancelCounterDraft", { code: state.room.code, tradeId });
      if (!reply?.ok) showToast(reply?.error || "取消还价失败。");
    },
    onCancelTradeProposal: (tradeId) => emitAck("cancelTradeProposal", { code: state.room.code, tradeId }),
    onRespondTrade: async (tradeId, accepted) => {
      const reply = await emitAck("respondTradeProposal", {
        code: state.room.code,
        tradeId,
        accepted,
      });
      if (reply?.room) {
        syncView({ room: reply.room, game: reply.game });
      }
      return reply;
    },
  });
  initTestTools({
    onStateUpdate: (payload) => syncView(payload),
    onAuditReport: (title, summary, checks) => openAuditResultModal(title, summary, checks),
  });
  document.querySelector("#homeTestActions").hidden = !isTestMode;
  initAudio();
  bindEvents();

  let initialSeat = readActiveSeat();
  let landingTimer;
  let syncingSocketId;
  if (initialSeat) {
    landingTimer = setTimeout(() => {
      initialSeat = null;
      showLanding();
    }, 1500);
  } else showLanding();

  const socket = connectSocket({
    onConnectionStatus: showRoomStatus,
    onReconnected: () => {
      if (state.room) showRoomStatus(`已回到房间 ${state.room.code}`, "restored", 1800);
    },
    onConnect: async () => {
      const active = state.room && state.token
        ? { code: state.room.code, playerId: state.playerId, token: state.token }
        : initialSeat;
      if (!active) return false;
      const starting = !state.room;
      const connectionId = socket.id;
      syncingSocketId = connectionId;
      const reply = await new Promise((resolve) => {
        socket.timeout(starting ? 1500 : 4000).emit("resumeRoom", active, (error, response) => resolve(error ? null : response));
      });
      if (syncingSocketId === connectionId) syncingSocketId = null;
      if (socket.id !== connectionId || (starting ? initialSeat !== active : state.token !== active.token)) return false;
      if (reply?.ok) {
        clearTimeout(landingTimer);
        initialSeat = null;
        state.playerId = reply.selfId;
        state.token = reply.token || active.token;
        syncView({ room: reply.room, game: reply.game });
        return true;
      } else if (starting) {
        clearTimeout(landingTimer);
        initialSeat = null;
        if (reply) clearActiveSeat();
        showLanding();
      } else if (reply) {
        returnToHome();
        homeErrorEl.textContent = reply.error || "无法恢复原来的座位。";
      } else {
        socket.disconnect().connect();
      }
      return false;
    },
    onRoomKicked: ({ code, reason }) => {
      if (code !== state.room?.code && code !== initialSeat?.code) return;
      clearTimeout(landingTimer);
      initialSeat = null;
      returnToHome(reason || "你已被房主请离该牌桌。");
    },
    onRoomState: (room) => {
      if (state.room && state.room.code === room.code) {
        syncView({ room });
      }
    },
    onGameStarted: ({ room, game }) => {
      if (state.playerId && (!state.room || state.room.code === room.code)) syncView({ room, game });
    },
    onGameState: ({ room, game }) => {
      if (state.playerId && (!state.room || state.room.code === room.code)) syncView({ room, game });
    },
    onTradeProposal: (proposal) => {
      if (proposal?.toId !== state.playerId || !state.game || ["income", "final"].includes(state.game.phase)) return;
      if (!state.incomingTradeQueue.some(({ id }) => id === proposal.id)) triggerHaptic([18]);
      playSfx("tradeOffer");
      if (state.tradeMapPick.active) {
        endTradeMapPick();
        markResumeComposerAfterIncoming();
      }
      syncIncomingTrades(undefined, { incoming: proposal });
    },
    onTradeResolved: (result) => {
      syncIncomingTrades(undefined, { resolvedId: result?.proposal?.id });
      if (result?.text) showToast(result.text, 3000);
      if (result?.accepted === false) playSfx("tradeDecline");
      if (result?.accepted) {
        const { fromId, toId } = result.proposal || {};
        if ([fromId, toId].includes(state.playerId)) {
          playSfx("trade");
          triggerHaptic([16, 40, 20]);
        }
        showPhaseBanner("自由谈判", "交易达成！", 900);
      }
    },
  });

  socket?.on("tableShout", showTableShout);
  socket?.on("playerReaction", (reaction) => {
    if (state.screen !== "game") return;
    playVoiceLine(getPlayerAvatarId(reaction.playerId), reaction.reactionId);
    showPlayerReaction(reaction);
  });

  const reconnectOnReturn = async () => {
    syncWakeLock();
    const code = state.room?.code;
    if (!code || !socket || document.visibilityState !== "visible") return;
    if (!socket.connected) {
      socket.connect();
      return;
    }
    const connectionId = socket.id;
    if (syncingSocketId === connectionId) return;
    syncingSocketId = connectionId;
    const token = state.token;
    const reply = await new Promise((resolve) => {
      socket.timeout(4000).emit("syncRoom", { code }, (error, response) => resolve(error ? null : response));
    });
    if (syncingSocketId === connectionId) syncingSocketId = null;
    if (socket.id !== connectionId || state.token !== token || state.room?.code !== code) return;
    if (reply?.ok) syncView({ room: reply.room, game: reply.game });
    else if (reply) returnToHome(reply.error || "无法恢复原来的座位。");
    else socket.disconnect().connect();
  };
  document.addEventListener("visibilitychange", reconnectOnReturn);
  window.addEventListener("pageshow", reconnectOnReturn);

  const net = networkInfo = await fetchNetworkInfo();
  if (net?.preferredLan || net?.lan?.length) {
    lanUrlTextEl.textContent = `局域网：${net.preferredLan || net.lan[0]}`;
  } else if (net?.local) {
    lanUrlTextEl.textContent = `本机：${net.local}`;
  } else {
    lanUrlTextEl.textContent = "在线联机就绪";
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  initPwaInstallHelper();
}

function initPwaInstallHelper() {
  const bar = document.querySelector("#pwaInstallBar");
  const btn = document.querySelector("#pwaInstallButton");
  const hint = document.querySelector("#pwaInstallHint");
  if (!bar || !btn || !hint) return;

  const isStandalone = window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;
  if (isStandalone) return;

  const ua = navigator.userAgent || "";
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isMobile = isIOS || /Android/i.test(ua);
  let deferredPrompt = null;

  if (isIOS) {
    bar.hidden = false;
    hint.textContent = "点底部「分享」→「添加到主屏幕」即可全屏畅玩";
    btn.textContent = "查看步骤";
  } else if (isMobile) {
    bar.hidden = false;
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    bar.hidden = false;
    hint.textContent = "一键保存到桌面，打开直接全屏无地址栏";
    btn.textContent = "立即添加";
  });

  window.addEventListener("appinstalled", () => {
    bar.hidden = true;
    deferredPrompt = null;
  });

  btn.addEventListener("click", async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice.catch(() => null);
      if (choice?.outcome === "accepted") bar.hidden = true;
      deferredPrompt = null;
      return;
    }
    if (isIOS) {
      hint.textContent = "① 点 Safari 底部「分享(方框向上箭头)」→ ② 点「添加到主屏幕」→ ③ 从桌面图标打开即全屏！";
      btn.textContent = "知道了";
    } else {
      hint.textContent = "点浏览器右上角菜单 →「添加到主屏幕 / 安装应用」即可全屏打开。";
    }
  });
}

bootstrap();
