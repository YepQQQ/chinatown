import { FALLBACK_NAMES, PLAYER_AVATARS, PLAYER_COLORS, PLAYER_PALETTE, SHOP_BY_ID } from "/shared/constants.js";

const PROFILE_KEY = "chinatownProfile";
const DEFAULT_TRADE_TITLE = "发起商业谈判";
const SESSION_KEY = "chinatownAcSession";
const TEST_MODE_KEY = "chinatownTestMode";

export const params = new URLSearchParams(window.location.search);
let storedTestMode = null;
try { storedTestMode = localStorage.getItem(TEST_MODE_KEY); } catch {}
export const isTestMode = params.get("test") === "1"
  || (params.get("test") !== "0" && storedTestMode === "1");

export function setTestModeEnabled(enabled) {
  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.delete("test");
  nextUrl.searchParams.delete("dev");
  try {
    localStorage.setItem(TEST_MODE_KEY, enabled ? "1" : "0");
  } catch {
    nextUrl.searchParams.set("test", enabled ? "1" : "0");
  }
  window.location.replace(nextUrl.toString());
}

export const state = {
  screen: "home",
  room: null,
  game: null,
  playerId: null,
  token: null,

  // Client interactive selections
  activeDockTab: "deeds",
  dockExpanded: false,
  selectedDeedKeeps: new Set(),
  selectedShopId: null,
  locatedLotId: null,
  zoomedDistrictId: null,
  zoomSelectMode: false,
  highlightedPlayerId: null,

  // Trade UI state
  tradeDraft: makeEmptyTradeDraft(),
  tradeMapPick: { active: false },
  tradeComposerTitle: DEFAULT_TRADE_TITLE,
  incomingTrade: null,
  incomingTradeQueue: [],
  incomingTradePeek: { active: false },

  // Guards
  finalModalShown: false,
  lastPhaseKey: "",
};

export function makeEmptyTradeDraft(targetId = null) {
  return {
    targetId,
    offerCash: 0,
    requestCash: 0,
    offerLots: new Set(),
    requestLots: new Set(),
    offerShops: {},
    requestShops: {},
  };
}

export function randomFallbackName(usedNames = []) {
  const used = new Set(usedNames.filter(Boolean));
  const pool = FALLBACK_NAMES.filter((name) => !used.has(name));
  const list = pool.length ? pool : FALLBACK_NAMES;
  return list[Math.floor(Math.random() * list.length)];
}

export function saveSession() {
  if (!state.room?.code || !state.playerId) return;
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      code: state.room.code,
      playerId: state.playerId,
      token: state.token || "",
    }),
  );
}

export function readSession() {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
  } catch {
    return null;
  }
}

export function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
}

export function getSelfPlayer() {
  return state.room?.players?.find((p) => p.id === state.playerId) || null;
}

export function getPlayerById(playerId) {
  return state.room?.players?.find((p) => p.id === playerId) || null;
}

export function isHost() {
  return Boolean(state.room && state.playerId && state.room.hostId === state.playerId);
}

function normalizeProfile(profile) {
  return {
    avatarId: PLAYER_AVATARS.some(({ id }) => id === profile?.avatarId) ? profile.avatarId : "a1",
    color: PLAYER_COLORS.includes(profile?.color) ? profile.color : "red",
  };
}

let preferredProfile;
try { preferredProfile = normalizeProfile(JSON.parse(localStorage.getItem(PROFILE_KEY))); }
catch { preferredProfile = normalizeProfile(null); }

export function getPreferredProfile() {
  return { ...preferredProfile };
}

export function savePreferredProfile(profile) {
  preferredProfile = normalizeProfile(profile);
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(preferredProfile)); } catch {}
}

export function getPortraitForPlayer(player, fallbackIndex = 0) {
  return PLAYER_AVATARS.find(({ id }) => id === player?.avatarId)?.portrait
    || PLAYER_PALETTE[player?.color]?.portrait
    || getFallbackPortrait(fallbackIndex);
}

export function getFallbackPortrait(index = 0) {
  return `/assets/ac_v1/avatars/p${(index % 4) + 1}.webp`;
}

export function getOwnedLotMap() {
  const map = new Map();
  (state.game?.publicLots || []).forEach((item) => {
    map.set(Number(item.lotId), item);
  });
  return map;
}

export function getPlayerLotIds(playerId) {
  return (state.game?.publicLots || [])
    .filter((item) => item.playerId === playerId)
    .map((item) => Number(item.lotId))
    .sort((a, b) => a - b);
}

export function groupShopCards(cards = []) {
  const groups = new Map();
  cards.forEach((card) => {
    const info = SHOP_BY_ID[card.id] || card;
    const prev = groups.get(card.id) || { ...info, count: 0 };
    prev.count += 1;
    groups.set(card.id, prev);
  });
  return [...groups.values()].sort((a, b) => a.size - b.size || a.name.localeCompare(b.name, "zh-Hans-CN"));
}

export function phaseMeta(phase) {
  switch (phase) {
    case "building-draft":
      return { chip: "选地保留", hint: "点选地图高亮格或下方地契保留本年地块" };
    case "building-reveal":
      return { chip: "地块公示", hint: "全员已选地，即将发放本年商铺..." };
    case "shop-draft":
      return { chip: "开店交易", hint: "点选或拖拽下方商铺到空地开店，或自由交易" };
    case "income":
      return { chip: "年度结算", hint: "本年所有商铺收入已自动入账" };
    case "final":
      return { chip: "终局排名", hint: "6 年经营结束，查看唐人街首富榜" };
    default:
      return { chip: "准备中", hint: "等待房主开始游戏" };
  }
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function resetClientGameState() {
  state.room = null;
  state.game = null;
  state.playerId = null;
  state.token = null;
  state.activeDockTab = "deeds";
  state.dockExpanded = false;
  state.selectedDeedKeeps = new Set();
  state.selectedShopId = null;
  state.locatedLotId = null;
  state.zoomedDistrictId = null;
  state.zoomSelectMode = false;
  state.highlightedPlayerId = null;
  state.tradeDraft = makeEmptyTradeDraft();
  state.tradeMapPick = { active: false };
  state.tradeComposerTitle = DEFAULT_TRADE_TITLE;
  state.incomingTrade = null;
  state.incomingTradeQueue = [];
  state.incomingTradePeek.active = false;
  state.finalModalShown = false;
  state.lastPhaseKey = "";
  clearSession();
}
