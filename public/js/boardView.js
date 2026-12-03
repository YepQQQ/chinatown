import { playSfx, triggerHaptic } from "./audio.js";
export { playSfx };
import { DISTRICTS, LOT_NEIGHBORS, PLAYER_PALETTE, SHOP_BY_ID } from "/shared/constants.js";
import { formatMoney, getIncomeForBusinessSize, getShopComponentIds, partitionShopComponent } from "/shared/rules.js";
import { getOwnedLotMap, isTestMode, state } from "./state.js";
import {
  TILE_W, TILE_H, GAP_X, GAP_Y, PAD_TOP, TILE_LIP, WORLD_W, WORLD_H, FIT_W, FIT_H, FIT_CY, ROW_SHOP_WIDTH, DISTRICT_SLOT, lotMeta, centers, districtRects, districtSignRects, orderedLots, chainIncome, buildActiveChains
} from "./board/boardGeometry.js";
import {
  clamp, reducedMotion, rrOn, paintRoundRect, ellipse, spawnSparkles, triggerChainWave, waveAnims, shakeAnims, yearLightMix, updateYearLight, drawYearLight, drawChainFestoonGarlands, drawPaifangLanterns, drawPondKoiAndRipples, drawButterflies, drawBirds, drawStoneLanternGlows, drawMeadowBreeze,
  drawPlacementRipples, drawPayoutHighlights, drawShopParticles, drawFeedback, drawPayoutCoins,
  addRipple, showPlacementLabel, playIncomePayoutFx as playPayout,
  startChainCelebration, chainCelebrationScale, clearChainCelebrations,
} from "./board/boardEffects.js";

const LOT_FONT = '700 29px "SF Pro Rounded", "Hiragino Maru Gothic ProN", "PingFang SC", -apple-system, BlinkMacSystemFont, sans-serif';
const BOARD_BASE_SRC = "/assets/ac_v1/board_base_v5.webp";
const FALLBACK_BOARD_BASE_SRC = "/assets/ac_v1/board_base_v4.webp";
const SINGLE_SHOP_BAND_H = 21;
const ISLAND_SRC = "/assets/ac_v1/island_bg.webp";
const BOARD_FEATHER = 24;
const SHOP_ANCHOR = .92;
const LANDMARK_ANCHOR = .94;
const LANDMARK_NAMES = {
  clothing: "锦绣百货大楼",
  florist: "玻璃花房大堂",
  jewelry: "金钻宝阁",
  laundry: "蒸汽大洗衣房",
  pawn: "朱红大当铺",
  dimsum: "御膳大茶楼",
  antique: "紫檀珍宝阁",
  factory: "红砖大工坊",
  restaurant: "皇家大酒楼",
};

const DRAFT_PALETTES = {
  cyan: { hex: "#2FB88A", edge: "#1E8F63", deep: "#17684A", link: "#68AF91", soft: "#E4F7EC", starOwn: "#92DFC0", glow: "rgba(42, 168, 118, .26)", glowHover: "rgba(42, 168, 118, .46)", shadow: "rgba(30, 116, 77, .28)", family: "green" },
  purple: { hex: "#934BE6", edge: "#7130C2", deep: "#511D94", link: "#AA7CE8", soft: "#F2E8FF", starOwn: "#C8A6F5", glow: "rgba(147, 75, 230, .24)", glowHover: "rgba(147, 75, 230, .44)", shadow: "rgba(97, 42, 166, .28)", family: "violet" },
  teal: { hex: "#129CB8", edge: "#0B7890", deep: "#085769", link: "#5FBCD0", soft: "#E2F7FB", starOwn: "#8ED9EA", glow: "rgba(18, 156, 184, .24)", glowHover: "rgba(18, 156, 184, .44)", shadow: "rgba(11, 108, 128, .28)", family: "green" },
  magenta: { hex: "#E63B8A", edge: "#BA216B", deep: "#8B144F", link: "#EC79AF", soft: "#FFE8F3", starOwn: "#F7A6CE", glow: "rgba(230, 59, 138, .24)", glowHover: "rgba(230, 59, 138, .44)", shadow: "rgba(163, 28, 92, .28)", family: "violet" },
  blue: { hex: "#3F84E5", edge: "#2564C4", deep: "#1A4891", link: "#7AA8EE", soft: "#E8F1FF", starOwn: "#A4C5F7", glow: "rgba(63, 132, 229, .24)", glowHover: "rgba(63, 132, 229, .44)", shadow: "rgba(37, 100, 196, .28)", family: "blue" },
  orange: { hex: "#F26C1D", edge: "#C74E0B", deep: "#933705", link: "#F59C64", soft: "#FFF0E5", starOwn: "#F9BD95", glow: "rgba(242, 108, 29, .24)", glowHover: "rgba(242, 108, 29, .44)", shadow: "rgba(176, 68, 11, .28)", family: "warm" },
  gold: { hex: "#E5A01D", edge: "#B87809", deep: "#855403", link: "#ECC065", soft: "#FFF6DE", starOwn: "#F5D58E", glow: "rgba(229, 160, 29, .26)", glowHover: "rgba(229, 160, 29, .46)", shadow: "rgba(161, 105, 9, .28)", family: "warm" },
  red: { hex: "#E85D52", edge: "#C23D33", deep: "#91261E", link: "#EE8C84", soft: "#FFECEA", starOwn: "#F5B1AB", glow: "rgba(232, 93, 82, .24)", glowHover: "rgba(232, 93, 82, .44)", shadow: "rgba(168, 52, 44, .28)", family: "warm" },
};
const DRAFT_COLOR_PRIORITY = ["cyan", "purple", "teal", "magenta", "blue", "orange", "gold", "red"];

function resolveDraftTheme() {
  const used = new Set((state.room?.players || []).map((p) => p.color).filter(Boolean));
  const usedFamilies = new Set([...used].map((c) => DRAFT_PALETTES[c]?.family).filter(Boolean));
  const freshFamily = DRAFT_COLOR_PRIORITY.find((c) => !used.has(c) && !usedFamilies.has(DRAFT_PALETTES[c].family));
  const unused = freshFamily || DRAFT_COLOR_PRIORITY.find((c) => !used.has(c)) || "cyan";
  return DRAFT_PALETTES[unused];
}

const BUILD_GLAZE = { hex: "#F5BF89" };
const TRADE_OFFER_STYLE = { label: "出", color: "#E85D4F", edge: "#FFD36B" };
const INCOMING_TRADE_GAIN_STYLE = { label: "得", color: "#168565", edge: "#B7F4DA" };
const TRADE_REQUEST_STYLE = { label: "要", color: "#2F7DF6", edge: "#B7E7FF" };


// Runtime state
let canvas = null;
let ctx = null;
let viewportEl = null;
let callbacks = {};
let viewW = 390;
let viewH = 660;
let dpr = 2;

let staticCanvas = null;
let collapsedDock = null;
let incomingTradePeekBarEl = null;
let tradeMapPickBarEl = null;
let overviewButton = null;
let celebrationRail = null;

const overviewCamera = { x: WORLD_W / 2, y: FIT_CY, zoom: 1 };
const cam = { ...overviewCamera };
let camImpactY = 0;
let frameInvX = 1;
let boardProjection = null;

let drag = null;
let hoveredLotId = null;
let hoveredDistrictSignId = null;
let externalDragShopId = null;
let externalDragLotId = null;
let locateTimer = null;
let rafId = 0;
let lastFrame = performance.now();
let lastZoomPct = 100;

// Juice & evolution animations
const dropAnims = new Map();
let dealCards = [];
let shopCards = [];
let revealBursts = [];
let placementSnapshot = null;
let disconnectedGame;

// Image cache
const imgCache = new Map();

function loadImage(src, onload) {
  if (!src) return null;
  let img = imgCache.get(src);
  if (!img) {
    img = new Image();
    if (onload) img.onload = onload;
    img.src = src;
    imgCache.set(src, img);
  }
  return img;
}

function preloadAssets() {
  Object.values(SHOP_BY_ID).forEach((shop) => {
    loadImage(shop.image);
    loadImage(shop.landmark);
  });
  loadImage(ISLAND_SRC);
  const invalidateBoard = () => { staticCanvas = null; };
  const board = loadImage(BOARD_BASE_SRC, invalidateBoard);
  board.onerror = () => loadImage(FALLBACK_BOARD_BASE_SRC, invalidateBoard);
}

function syncCanvasSize() {
  if (!canvas || !viewportEl) return;
  const w = viewportEl.clientWidth;
  const h = viewportEl.clientHeight;
  if (w < 10 || h < 10) return;
  viewW = w;
  viewH = h;
  dpr = Math.min(2, window.devicePixelRatio || 1.5);
  const pw = Math.round(viewW * dpr);
  const ph = Math.round(viewH * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
}

function visibleRect(element) {
  if (!element || element.hidden) return null;
  const rect = element.getBoundingClientRect();
  return rect.width && rect.height && getComputedStyle(element).visibility === "visible" ? rect : null;
}

function measureBottomOverlap(viewport, rect) {
  if (!viewport || !rect || rect.left >= viewport.right || rect.right <= viewport.left) return 0;
  return Math.max(0, Math.min(viewport.bottom, rect.bottom) - Math.max(viewport.top, rect.top));
}

function getSafeBoardRect() {
  const viewport = viewportEl?.getBoundingClientRect();
  const dockRect = collapsedDock && !collapsedDock.hidden ? collapsedDock.getBoundingClientRect() : null;
  const dock = dockRect && dockRect.width && dockRect.height ? dockRect : null;
  // On narrow stages, short-distance touch adjustment can otherwise select the panda over a wood sign.
  const narrowStageInset = viewW <= 260 ? 50 : 4;
  const topInset = Math.min(narrowStageInset, viewH / 2);
  const bottomOverlap = Math.max(
    measureBottomOverlap(viewport, dock),
    measureBottomOverlap(viewport, visibleRect(incomingTradePeekBarEl)),
    measureBottomOverlap(viewport, visibleRect(tradeMapPickBarEl)),
  );
  const botInset = bottomOverlap + 4;
  const available = Math.max(1, viewH - topInset - botInset);
  return {
    safeCenterX: viewW / 2,
    safeCenterY: topInset + available / 2,
    safeH: available,
  };
}

function getFitScales(safe = getSafeBoardRect()) {
  const sy = Math.min((viewW * 0.96) / FIT_W, (safe.safeH * 0.992) / FIT_H);
  // Widen the board slightly on short screens while keeping overlay sprites proportional.
  const maxSX = (viewW * 0.945) / FIT_W;
  const sx = clamp(maxSX, sy, sy * 1.18);
  return { sx, sy, invX: sy / sx };
}

function districtCamera(safe, { sx, sy }) {
  const id = state.zoomedDistrictId;
  const rect = districtRects[id];
  if (!rect) return overviewCamera;
  const top = districtSignRects[id].y;
  const height = rect.y + rect.h - top;
  return {
    x: rect.x + rect.w / 2,
    y: top + height / 2,
    zoom: .82 * Math.min(viewW / (rect.w * sx), safe.safeH / (height * sy)),
  };
}

function getBoardProjection() {
  if (boardProjection) return boardProjection;
  const safe = getSafeBoardRect();
  const { sx, sy } = getFitScales(safe);
  return projectBoard(safe, sx * cam.zoom, sy * cam.zoom);
}

function projectBoard(safe, sx, sy) {
  return { x: safe.safeCenterX - cam.x * sx, y: safe.safeCenterY + camImpactY - cam.y * sy, sx, sy };
}

function worldToScreen(wx, wy) {
  const { x, y, sx, sy } = getBoardProjection();
  return { x: x + wx * sx, y: y + wy * sy };
}

function screenToWorld(sxPos, syPos) {
  const { x, y, sx, sy } = getBoardProjection();
  return { x: (sxPos - x) / sx, y: (syPos - y) / sy };
}

function clientToStage(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  return {
    x: (clientX - r.left) * (viewW / Math.max(1, r.width)),
    y: (clientY - r.top) * (viewH / Math.max(1, r.height)),
  };
}

function verticalGradient(c, y, h, top, bottom) {
  const gradient = c.createLinearGradient(0, y, 0, y + h);
  gradient.addColorStop(0, top);
  gradient.addColorStop(1, bottom);
  return gradient;
}

function drawLotGlaze(x, y, glaze, creamAlpha, tintAlpha) {
  ctx.save();
  rrOn(ctx, x + 2, y + 2, TILE_W - 4, TILE_H - TILE_LIP - 3, 11);
  ctx.globalAlpha = creamAlpha;
  ctx.fillStyle = "#FFFDF6";
  ctx.fill();
  ctx.globalAlpha = tintAlpha;
  ctx.fillStyle = glaze.hex;
  ctx.fill();
  ctx.globalAlpha = 1;
  rrOn(ctx, x + 4, y + 4, TILE_W - 8, TILE_H - TILE_LIP - 7, 8);
  ctx.strokeStyle = "rgba(255,252,242,.75)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawCandidateLot(x, y, w, h, now, isHover, draftTheme) {
  ctx.save();
  rrOn(ctx, x + 1.5, y + 1.5, w - 3, h - TILE_LIP - 2, 11);
  ctx.fillStyle = verticalGradient(ctx, y, h - TILE_LIP, "#FFFFFF", "#FFFDF9");
  ctx.fill();

  rrOn(ctx, x - .5, y - .5, w + 1, h - TILE_LIP + 1.5, 12.5);
  ctx.strokeStyle = isHover ? draftTheme.glowHover : draftTheme.glow;
  ctx.lineWidth = 6;
  ctx.stroke();

  rrOn(ctx, x + 2.5, y + 2.5, w - 5, h - TILE_LIP - 4, 10);
  ctx.strokeStyle = draftTheme.edge;
  ctx.lineWidth = isHover ? 3.8 : 3.2;
  ctx.setLineDash([7, 5]);
  ctx.lineDashOffset = reducedMotion ? 0 : -(now / 42 % 12);
  ctx.stroke();
  ctx.restore();
}

function drawDraftAdjacencyStar(x, y, radius, own, draftTheme) {
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x + 2, y - 2, x + radius, y);
  ctx.quadraticCurveTo(x + 2, y + 2, x, y + radius);
  ctx.quadraticCurveTo(x - 2, y + 2, x - radius, y);
  ctx.quadraticCurveTo(x - 2, y - 2, x, y - radius);
  ctx.closePath();
  ctx.fillStyle = own ? draftTheme.starOwn : draftTheme.soft;
  ctx.strokeStyle = own ? draftTheme.edge : draftTheme.link;
  ctx.lineWidth = 1.5;
  ctx.fill();
  ctx.stroke();
}

function getTradeFocusIds() {
  if (state.incomingTradePeek?.active && state.incomingTrade) {
    return new Set([state.playerId, state.incomingTrade.fromId].filter(Boolean));
  }
  if (state.tradeMapPick?.active && state.tradeDraft?.targetId) {
    return new Set([state.playerId, state.tradeDraft.targetId].filter(Boolean));
  }
  return null;
}

function isOwnerDimmed(ownerId) {
  if (state.highlightedPlayerId) return ownerId !== state.highlightedPlayerId;
  const focus = getTradeFocusIds();
  return Boolean(focus && !focus.has(ownerId));
}

function shopOpacity(ownerId) {
  return isOwnerDimmed(ownerId) ? .44 : 1;
}

function drawMergedChainFoundations(chains, ownedMap, placedShops) {
  for (const chain of chains) {
    if (chain.ids.length < 2) continue;
    const owner = ownedMap.get(chain.ids[0]);
    const palette = PLAYER_PALETTE[owner?.color];
    const color = palette?.hex || "#9B7854";
    const alpha = shopOpacity(placedShops[chain.heroId]?.ownerId);
    ctx.save();
    ctx.beginPath();
    for (const id of chain.ids) {
      const m = lotMeta[id];
      ctx.rect(m.x + 1, m.y + 1, TILE_W - 2, TILE_H - 2);
      if (chain.idSet.has(chain.gridIds.get(`${m.row},${m.col + 1}`))) {
        ctx.rect(m.x + TILE_W - 1, m.y + 1, GAP_X + 2, TILE_H - 2);
      }
      if (chain.idSet.has(chain.gridIds.get(`${m.row + 1},${m.col}`))) {
        ctx.rect(m.x + 1, m.y + TILE_H - 1, TILE_W - 2, GAP_Y + 2);
      }
    }
    ctx.globalAlpha = .56 * alpha;
    ctx.fillStyle = "#FFFDF6";
    ctx.fill();
    if (palette) {
      ctx.globalAlpha = .11 * alpha;
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.globalAlpha = alpha;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.save();
    ctx.clip();
    ctx.beginPath();
    for (const id of chain.ids) {
      const m = lotMeta[id];
      const { row, col } = m;
      const neighbor = (r, c) => chain.gridIds.has(`${r},${c}`);
      const x0 = m.x + 1, x1 = m.x + TILE_W - 1;
      const y0 = m.y + 1, y1 = m.y + TILE_H - 1;
      if (!neighbor(row - 1, col)) {
        ctx.moveTo(x0 - (neighbor(row, col - 1) ? GAP_X / 2 + 1 : 0), y0);
        ctx.lineTo(x1 + (neighbor(row, col + 1) ? GAP_X / 2 + 1 : 0), y0);
      }
      if (!neighbor(row + 1, col)) {
        ctx.moveTo(x0 - (neighbor(row, col - 1) ? GAP_X / 2 + 1 : 0), y1);
        ctx.lineTo(x1 + (neighbor(row, col + 1) ? GAP_X / 2 + 1 : 0), y1);
      }
      if (!neighbor(row, col - 1)) {
        ctx.moveTo(x0, y0 - (neighbor(row - 1, col) ? GAP_Y / 2 + 1 : 0));
        ctx.lineTo(x0, y1 + (neighbor(row + 1, col) ? GAP_Y / 2 + 1 : 0));
      }
      if (!neighbor(row, col + 1)) {
        ctx.moveTo(x1, y0 - (neighbor(row - 1, col) ? GAP_Y / 2 + 1 : 0));
        ctx.lineTo(x1, y1 + (neighbor(row + 1, col) ? GAP_Y / 2 + 1 : 0));
      }
    }
    ctx.strokeStyle = "rgba(255,249,233,.8)";
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }
}

function drawHorizontalFenceRun(c, x1, x2, y) {
  const len = x2 - x1;
  if (len < 12) return;
  c.save();
  // Soft warm ground contact shadow
  c.fillStyle = "rgba(68, 46, 20, 0.24)";
  rrOn(c, x1 + 2, y + 3, len, 6, 3);
  c.fill();
  // Twin honey-oak horizontal rails
  for (const ry of [y - 7, y - 2]) {
    c.fillStyle = "#C78A4B";
    c.strokeStyle = "#855222";
    c.lineWidth = 1.2;
    rrOn(c, x1, ry, len, 3.6, 1.8);
    c.fill();
    c.stroke();
    c.fillStyle = "rgba(255, 236, 198, 0.52)";
    c.fillRect(x1 + 2, ry + 0.5, Math.max(0, len - 4), 1);
  }
  // Rounded vertical wooden pickets / posts along the run
  const count = Math.max(2, Math.round(len / 21) + 1);
  for (let i = 0; i < count; i += 1) {
    const px = x1 + (len * i) / (count - 1);
    const isEnd = i === 0 || i === count - 1;
    const pw = isEnd ? 8.4 : 6.6;
    const ph = isEnd ? 15.5 : 13.5;
    const py = y - ph + 4;
    c.fillStyle = isEnd ? "#D39654" : "#DC9F5C";
    c.strokeStyle = "#845020";
    c.lineWidth = 1.3;
    rrOn(c, px - pw / 2, py, pw, ph, 2.8);
    c.fill();
    c.stroke();
    // Sunlit wooden post cap highlight
    c.fillStyle = "#FBE2B4";
    rrOn(c, px - pw / 2 + 1.2, py + 1, pw - 2.4, 3.2, 1.4);
    c.fill();
  }
  c.restore();
}

function drawVerticalFenceRun(c, x, y1, y2) {
  const len = y2 - y1;
  if (len < 12) return;
  c.save();
  // Soft shadow
  c.fillStyle = "rgba(68, 46, 20, 0.22)";
  rrOn(c, x - 2, y1 + 3, 7, len, 3);
  c.fill();
  // Vertical honey-oak side rail
  c.fillStyle = "#C78A4B";
  c.strokeStyle = "#855222";
  c.lineWidth = 1.2;
  rrOn(c, x - 2.5, y1, 5, len, 2.4);
  c.fill();
  c.stroke();
  c.fillStyle = "rgba(255, 236, 198, 0.48)";
  c.fillRect(x - 1.2, y1 + 2, 1.4, Math.max(0, len - 4));
  // Cute wooden posts spaced evenly
  const count = Math.max(2, Math.round(len / 22) + 1);
  for (let i = 0; i < count; i += 1) {
    const py = y1 + (len * i) / (count - 1);
    const isEnd = i === 0 || i === count - 1;
    const pw = isEnd ? 9 : 7.6;
    const ph = isEnd ? 10 : 8.4;
    c.fillStyle = isEnd ? "#D39654" : "#DC9F5C";
    c.strokeStyle = "#845020";
    c.lineWidth = 1.3;
    rrOn(c, x - pw / 2, py - ph / 2 - 2, pw, ph, 2.8);
    c.fill();
    c.stroke();
    c.fillStyle = "#FBE2B4";
    rrOn(c, x - pw / 2 + 1.2, py - ph / 2 - 1, pw - 2.4, 2.8, 1.2);
    c.fill();
  }
  c.restore();
}

function drawDistrictFencesOn(c) {
  const OFF_X = 13.5;
  const OFF_TOP = 11.5;
  const OFF_BOT = 13;
  for (const d of DISTRICTS) {
    const slot = DISTRICT_SLOT[d.id];
    const hRuns = new Map(); // yKey -> Array<[x1, x2]>
    const vRuns = new Map(); // xKey -> Array<[y1, y2]>
    const pushSeg = (map, key, a, b) => {
      const k = Math.round(key * 2) / 2;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push([a, b]);
    };

    d.grid.forEach((row, r) => {
      row.forEach((id, col) => {
        if (!id) return;
        const m = lotMeta[id];
        const hasUp = Boolean(d.grid[r - 1]?.[col]);
        const hasDn = Boolean(d.grid[r + 1]?.[col]);
        const hasLt = Boolean(d.grid[r]?.[col - 1]);
        const hasRt = Boolean(d.grid[r]?.[col + 1]);
        const x1 = hasLt ? m.x - GAP_X / 2 : m.x - OFF_X;
        const x2 = hasRt ? m.x + m.w + GAP_X / 2 : m.x + m.w + OFF_X;
        const y1 = hasUp ? m.y - GAP_Y / 2 : m.y - OFF_TOP;
        const y2 = hasDn ? m.y + m.h + GAP_Y / 2 : m.y + m.h + OFF_BOT;

        if (!hasUp) pushSeg(hRuns, m.y - OFF_TOP, x1, x2);
        if (!hasDn) pushSeg(hRuns, m.y + m.h + OFF_BOT, x1, x2);
        if (!hasLt) pushSeg(vRuns, m.x - OFF_X, y1, y2);
        if (!hasRt) pushSeg(vRuns, m.x + m.w + OFF_X, y1, y2);
      });
    });

    const mergeRuns = (segs) => {
      segs.sort((a, b) => a[0] - b[0]);
      const merged = [];
      for (const [a, b] of segs) {
        const prev = merged[merged.length - 1];
        if (prev && a <= prev[1] + 2) prev[1] = Math.max(prev[1], b);
        else merged.push([a, b]);
      }
      return merged;
    };

    // Draw side vertical fences first, leaving a charming courtyard entrance gate on the central-avenue edge
    const aveEdgeX = slot.col === 0
      ? Math.max(...vRuns.keys())
      : Math.min(...vRuns.keys());

    for (const [x, segs] of vRuns.entries()) {
      for (const [y1, y2] of mergeRuns(segs)) {
        if (Math.abs(x - aveEdgeX) < 1 && y2 - y1 > 110) {
          const mid = (y1 + y2) / 2;
          drawVerticalFenceRun(c, x, y1, mid - 22);
          drawVerticalFenceRun(c, x, mid + 22, y2);
        } else {
          drawVerticalFenceRun(c, x, y1, y2);
        }
      }
    }
    for (const [y, segs] of hRuns.entries()) {
      for (const [x1, x2] of mergeRuns(segs)) {
        drawHorizontalFenceRun(c, x1, x2, y);
      }
    }
  }
}

function rebuildStaticWorld() {
  staticCanvas = document.createElement("canvas");
  staticCanvas.width = WORLD_W;
  staticCanvas.height = WORLD_H;
  const c = staticCanvas.getContext("2d");
  const board = loadImage(BOARD_BASE_SRC);
  const art = board.naturalWidth ? board : imgCache.get(FALLBACK_BOARD_BASE_SRC);
  if (art?.naturalWidth) c.drawImage(art, 0, 0, WORLD_W, WORLD_H);
  drawDistrictFencesOn(c);
  c.globalCompositeOperation = "destination-out";
  const east = WORLD_W - BOARD_FEATHER;
  const south = WORLD_H - BOARD_FEATHER;
  // Erase in strips so the center of the artwork remains fully opaque.
  for (const [rect, line] of [
    [[0, 0, BOARD_FEATHER, WORLD_H], [BOARD_FEATHER, 0, 0, 0]],
    [[east, 0, BOARD_FEATHER, WORLD_H], [east, 0, WORLD_W, 0]],
    [[0, 0, WORLD_W, BOARD_FEATHER], [0, BOARD_FEATHER, 0, 0]],
    [[0, south, WORLD_W, BOARD_FEATHER], [0, south, 0, WORLD_H]],
  ]) {
    const fade = c.createLinearGradient(...line);
    fade.addColorStop(0, "rgba(0,0,0,0)");
    fade.addColorStop(.25, "rgba(0,0,0,.16)");
    fade.addColorStop(.75, "rgba(0,0,0,.84)");
    fade.addColorStop(1, "#000");
    c.fillStyle = fade;
    c.fillRect(...rect);
  }
}


function activeShopTool() {
  if (state.game?.phase !== "shop-draft" || state.game?.shopPlacementConfirmed) return null;
  return externalDragShopId || state.selectedShopId || null;
}

function previewBuild(lotId, shopId) {
  const game = state.game;
  if (!game || !shopId) return null;
  const shopInfo = SHOP_BY_ID[shopId];
  if (!shopInfo) return null;
  const ownLots = game.ownLotIds || [];
  if (!ownLots.includes(lotId) || game.placedShops?.[lotId]) return null;

  const placed = game.placedShops || {};
  const neighbors = LOT_NEIGHBORS.get(lotId) || [];
  const adjSame = neighbors.filter((nid) => {
    const s = placed[nid];
    return s && s.ownerId === state.playerId && s.id === shopId;
  });

  const seenBefore = new Set();
  let beforeInc = 0;
  let beforeComplete = 0;
  for (const nid of adjSame) {
    if (seenBefore.has(nid)) continue;
    const comp = getShopComponentIds(placed, nid);
    comp.forEach((id) => seenBefore.add(id));
    for (const chunk of partitionShopComponent(comp, shopInfo.size)) {
      beforeInc += getIncomeForBusinessSize(chunk.length, shopInfo.size);
      if (chunk.length >= shopInfo.size) beforeComplete += 1;
    }
  }

  const afterIds = [lotId, ...seenBefore].sort((a, b) => a - b);
  const afterChunks = partitionShopComponent(afterIds, shopInfo.size);
  let afterInc = 0;
  let afterComplete = 0;
  let newLotChunk = [lotId];
  for (const chunk of afterChunks) {
    afterInc += getIncomeForBusinessSize(chunk.length, shopInfo.size);
    if (chunk.length >= shopInfo.size) afterComplete += 1;
    if (chunk.includes(lotId)) newLotChunk = chunk;
  }

  const completesFull = afterComplete > beforeComplete;
  const overflowsCap = afterIds.length > shopInfo.size && newLotChunk.length < afterIds.length;
  const linkedAdjSame = adjSame.filter((nid) => newLotChunk.includes(nid));

  return {
    delta: afterInc - beforeInc,
    count: newLotChunk.length,
    totalCount: afterIds.length,
    size: shopInfo.size,
    full: completesFull,
    overflowsCap,
    adjSame: linkedAdjSame,
    mergedIds: newLotChunk,
  };
}

export { triggerInvalidShake } from "./board/boardEffects.js";

export function playIncomePayoutFx(incomeRows = []) {
  playPayout(incomeRows, { phase: state.game?.phase, players: state.room?.players || [], viewportEl, viewW, worldToScreen });
}

function drawSprite(src, cx, baseY, width, alpha = 1, sx = 1, sy = 1, anchor = 0.94) {
  const im = loadImage(src);
  if (!im || !im.complete || !im.naturalWidth) return false;
  const rw = width;
  const rh = width * (im.naturalHeight / im.naturalWidth);
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(cx, baseY);
  ctx.scale(sx * frameInvX, sy);
  ctx.drawImage(im, -rw / 2, -rh * anchor, rw, rh);
  ctx.restore();
  return true;
}

function drawLandmarkFootprint(x, y, width) {
  const shadow = ctx.createRadialGradient(0, 0, width * .10, 0, 0, width * .49);
  shadow.addColorStop(0, "rgba(77,51,30,.35)");
  shadow.addColorStop(1, "rgba(77,51,30,0)");
  ctx.save();
  ctx.translate(x, y + 2);
  ctx.scale(1, .17);
  ellipse(ctx, 0, 0, width * .49, width * .49, shadow);
  ctx.restore();
  ellipse(ctx, x, y - 1, width * .37, 8, "rgba(161,123,76,.54)");
  ellipse(ctx, x, y - 4, width * .36, 6, "rgba(236,210,165,.72)");
}

function drawDistrictSigns() {
  ctx.save();
  ctx.font = '900 13px "PingFang SC", -apple-system, sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const d of DISTRICTS) {
    const r = districtSignRects[d.id];
    const focused = state.zoomedDistrictId === d.id;
    const active = focused || hoveredDistrictSignId === d.id;
    paintRoundRect(ctx, r.x, r.y + 3, r.w, r.h, 5, "#7D532D");
    paintRoundRect(ctx, r.x, r.y, r.w, r.h, 5, active ? "#FFF3C8" : "#FFF8E6");
    ctx.strokeStyle = active ? "#C78A28" : "#9E6E3E";
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = "#563B22";
    ctx.fillText(d.name, r.x + (r.w - (focused ? 10 : 0)) / 2, r.y + r.h / 2 + .5);
    if (focused) ellipse(ctx, r.x + r.w - 10, r.y + 11, 3.2, 3.2, "#72B982");
  }
  ctx.restore();
}

function drawTerritoryFlag(c, x, y, color) {
  c.save();
  c.translate(x + 3, y + 3);
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(19, 0);
  c.quadraticCurveTo(16, 7, 0, 19);
  c.closePath();
  c.fillStyle = color;
  c.fill();
  c.beginPath();
  c.moveTo(3, 4); c.lineTo(12, 4); c.lineTo(4, 12);
  c.strokeStyle = "rgba(255,252,242,.85)";
  c.lineWidth = 1;
  c.stroke();
  c.restore();
  const postX = x + TILE_W - 13;
  const postY = y + TILE_H - 15;
  ellipse(c, postX, postY + 7, 9, 2.5, "rgba(73,44,22,.22)");
  paintRoundRect(c, postX - 3.5, postY, 7, 8, 2, "#A9703C");
  ellipse(c, postX, postY, 5.5, 5.5, color);
  ellipse(c, postX - 1.6, postY - 1.7, 1.4, 1.4, "rgba(255,255,255,.86)");
}

function drawShopGlyph(shopId, cx, cy, r) {
  const c = ctx;
  c.save(); c.translate(cx, cy); c.scale(r / 9, r / 9);
  c.strokeStyle = "#FFFDF3"; c.fillStyle = "#FFFDF3";
  c.lineWidth = 1.7; c.lineCap = "round"; c.lineJoin = "round";
  c.beginPath();
  switch (shopId) {
    case "tea": c.moveTo(-6,-3); c.lineTo(4,-3); c.lineTo(3,4); c.quadraticCurveTo(-1,7,-5,4); c.closePath(); c.moveTo(4,-2); c.quadraticCurveTo(10,-2,6,3); break;
    case "dimsum": c.ellipse(0,3,7,2,0,0,Math.PI*2); c.moveTo(-7,2); c.lineTo(-7,-2); c.quadraticCurveTo(0,-8,7,-2); c.lineTo(7,2); c.moveTo(-2,-5); c.quadraticCurveTo(-4,-8,-2,-9); c.moveTo(2,-5); c.quadraticCurveTo(0,-8,2,-9); break;
    case "restaurant": c.moveTo(-7,1); c.quadraticCurveTo(0,9,7,1); c.closePath(); c.moveTo(-8,-1); c.lineTo(8,-1); c.moveTo(3,-7); c.lineTo(8,-3); break;
    case "florist": for(let i=0;i<5;i++){const a=i*Math.PI*2/5; c.moveTo(Math.cos(a)*2,Math.sin(a)*2);c.ellipse(Math.cos(a)*5,Math.sin(a)*5,2.7,3.5,a,0,Math.PI*2);} c.moveTo(1,0);c.arc(0,0,1.5,0,Math.PI*2); break;
    case "jewelry": c.moveTo(-7,-3);c.lineTo(-3,-7);c.lineTo(3,-7);c.lineTo(7,-3);c.lineTo(0,7);c.closePath();c.moveTo(-7,-3);c.lineTo(7,-3);c.moveTo(0,7);c.lineTo(-2,-3);c.lineTo(0,-7); break;
    case "antique": c.moveTo(-4,-7);c.lineTo(4,-7);c.moveTo(-2,-7);c.lineTo(-2,-3);c.quadraticCurveTo(-8,2,-4,6);c.quadraticCurveTo(0,8,4,6);c.quadraticCurveTo(8,2,2,-3);c.lineTo(2,-7); break;
    case "photo": c.roundRect(-7,-4,14,10,2);c.moveTo(-4,-4);c.lineTo(-2,-7);c.lineTo(2,-7);c.lineTo(4,-4);c.moveTo(3,1);c.arc(0,1,3,0,Math.PI*2); break;
    case "seafood": c.moveTo(-7,0);c.quadraticCurveTo(0,-8,6,0);c.quadraticCurveTo(0,8,-7,0);c.moveTo(6,0);c.lineTo(9,-4);c.lineTo(9,4);c.closePath(); break;
    case "clothing": c.moveTo(0,-6);c.quadraticCurveTo(0,-9,3,-8);c.quadraticCurveTo(6,-5,0,-3);c.lineTo(-8,4);c.quadraticCurveTo(-9,6,-6,6);c.lineTo(6,6);c.quadraticCurveTo(9,6,8,4);c.lineTo(0,-3); break;
    case "laundry": c.arc(-3,2,4,0,Math.PI*2);c.moveTo(7,-4);c.arc(4,-4,3,0,Math.PI*2);c.moveTo(7,5);c.arc(6,5,1,0,Math.PI*2); break;
    case "pawn": c.arc(0,0,7,0,Math.PI*2);c.moveTo(-3,-3);c.lineTo(3,-3);c.lineTo(3,3);c.lineTo(-3,3);c.closePath(); break;
    case "factory": for(let i=0;i<8;i++){const a=i*Math.PI/4;c.moveTo(Math.cos(a)*6,Math.sin(a)*6);c.lineTo(Math.cos(a)*8,Math.sin(a)*8);} c.moveTo(3,0);c.arc(0,0,3,0,Math.PI*2); break;
  }
  c.stroke(); c.restore();
}

function drawShopBadge(shopId, x, y, r = 7) {
  ellipse(ctx, x, y, r + 1, r + 1, SHOP_BY_ID[shopId]?.accent || "#C58A47");
  drawShopGlyph(shopId, x, y, r - 1);
}

function drawCreamPill(text, x, y, fontSize = 23, height = 34, mint = false, ownerColor = null) {
  ctx.font = `900 ${fontSize}px "PingFang SC", -apple-system, sans-serif`;
  const dotSpace = ownerColor ? 14 : 0;
  const w = Math.ceil(ctx.measureText(text).width) + 24 + dotSpace;
  const left = clamp(x - w / 2, 5, WORLD_W - w - 5);
  paintRoundRect(ctx, left, y + 3, w, height, height / 2, "rgba(84,59,28,.18)");
  paintRoundRect(ctx, left, y, w, height, height / 2, mint ? "#F0FFF6" : "#FFF0BD");
  ctx.strokeStyle = mint ? "#7BBF9D" : "#D7A23C";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = mint ? "#226B4D" : "#754514";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (ownerColor) {
    ellipse(ctx, left + 14, y + height / 2, 6.5, 6.5, "#FFF9E8");
    ellipse(ctx, left + 14, y + height / 2, 5, 5, ownerColor);
  }
  ctx.fillText(text, left + (w + dotSpace) / 2, y + height / 2 + 1);
}

function drawSingleShopBase(x, y, palette) {
  const color = palette?.hex || "#D98977";
  const w = TILE_W - 3;
  const h = TILE_H - TILE_LIP - 2;

  ctx.save();
  rrOn(ctx, x, y, w, h, 10);
  ctx.fillStyle = "#FFFDF6";
  ctx.fill();
  ctx.save();
  ctx.globalAlpha *= .10;
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

function drawSingleShopBand(x, y, lotId, name, maxSize, palette) {
  const color = palette?.hex || "#D98977";
  const bandColor = palette?.border || "#9B5143";
  const w = TILE_W - 3;
  const h = TILE_H - TILE_LIP - 2;
  const bandY = y + h - SINGLE_SHOP_BAND_H;

  ctx.save();
  rrOn(ctx, x, y, w, h, 10);
  ctx.save();
  ctx.clip();
  ctx.fillStyle = bandColor;
  ctx.fillRect(x, bandY, w, SINGLE_SHOP_BAND_H);
  ctx.restore();

  // Crisp bottom rim alignment
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x - 2, bandY, w + 4, SINGLE_SHOP_BAND_H + 3);
  ctx.clip();
  rrOn(ctx, x, y, w, h, 10);
  ctx.stroke();
  ctx.restore();

  ctx.font = '900 16px "PingFang SC", -apple-system, sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#FFFDF8";
  ctx.fillText(name, x + w / 2, bandY + SINGLE_SHOP_BAND_H / 2, w - 12);

  // Top-left scale indicator (1/3..1/6) so every shop's max chain cap is visible at a glance
  if (maxSize) {
    const capText = `1/${maxSize}`;
    ctx.font = '800 11.5px "SF Pro Rounded", "PingFang SC", sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255, 253, 246, 0.94)";
    ctx.fillStyle = "#8C5819";
    ctx.strokeText(capText, x + 4, y + 2.5);
    ctx.fillText(capText, x + 4, y + 2.5);
  }

  const id = String(lotId);
  const idX = x + w - 3.5;
  const idY = y + 2.5;
  ctx.font = '800 12.5px "SF Pro Rounded", "PingFang SC", sans-serif';
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3.2;
  ctx.strokeStyle = "rgba(255, 253, 246, 0.92)";
  ctx.fillStyle = palette?.text || "#5B4026";
  ctx.strokeText(id, idX, idY);
  ctx.fillText(id, idX, idY);
  ctx.restore();
}

function drawChainPlaque(titleText, incomeText, cx, cy, options) {
  const { ownerColor, shopId, full, compact, alpha = 1, coreMinX, coreMaxX, coreMinY, coreMaxY } = options;
  const h = compact ? 42 : 48;
  const titleFont = `900 ${compact ? 17.5 : 22}px "PingFang SC", -apple-system, sans-serif`;
  const incomeFont = `900 ${compact ? 14 : 18.5}px "PingFang SC", -apple-system, sans-serif`;
  ctx.font = titleFont;
  const titleWidth = ctx.measureText(titleText).width;
  ctx.font = incomeFont;
  const incomeWidth = ctx.measureText(incomeText).width;
  const coreW = coreMaxX - coreMinX;
  // Strictly constrain compact (1-column) plaques inside their own tile column so they never overlap neighbors!
  const maxW = compact ? Math.min(coreW - 2, TILE_W - 2) : coreW - 6;
  const showBadge = !compact && Math.max(titleWidth + 46, incomeWidth + 28) <= maxW;
  const titleLeftPad = showBadge ? 30 : 12;
  const incomeLeftPad = showBadge ? 12 : 12;
  const rightPad = compact ? 8 : 14;
  const w = Math.min(maxW, Math.ceil(Math.max(
    titleWidth + titleLeftPad + rightPad, incomeWidth + incomeLeftPad + rightPad,
  )));
  const left = clamp(cx - w / 2, coreMinX + 1, coreMaxX - w - 1);
  const top = clamp(cy - h / 2, coreMinY + 2, coreMaxY - h - 6);
  const accent = ownerColor || "#B88B58";

  ctx.save();
  ctx.globalAlpha *= alpha;
  paintRoundRect(ctx, left, top + 2, w, h, compact ? 9 : 11, "rgba(74, 52, 24, 0.20)");
  paintRoundRect(ctx, left, top, w, h, compact ? 9 : 11, full ? "rgba(255, 251, 236, 0.95)" : "rgba(255, 253, 246, 0.94)");
  ctx.strokeStyle = full ? "#D49A3A" : accent;
  ctx.lineWidth = full ? 2.4 : 2;
  ctx.stroke();

  if (showBadge) {
    drawShopBadge(shopId, left + 15, top + 14.5, 8.5);
  } else {
    paintRoundRect(ctx, left + 3.5, top + 5, 4, h - 10, 2, accent);
  }
  if (!compact) {
    paintRoundRect(ctx, left + w - 8.5, top + 5, 4.5, h - 10, 2.2, accent);
  }

  ctx.font = titleFont;
  ctx.fillStyle = "#3B2410";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(titleText, left + (w + titleLeftPad - rightPad) / 2, top + (compact ? 14 : 15), w - titleLeftPad - rightPad);
  ctx.font = incomeFont;
  ctx.fillStyle = full ? "#9A5208" : "#166843";
  ctx.fillText(incomeText, left + (w + incomeLeftPad - rightPad) / 2, top + (compact ? 31 : 35.5), w - incomeLeftPad - rightPad);
  ctx.restore();
}

function drawCrownBadge(x, y, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(frameInvX * scale, scale);
  ellipse(ctx, 0, 3, 20, 20, "rgba(84,59,28,.26)");
  ellipse(ctx, 0, 0, 20, 20, "#C69D5B");
  ellipse(ctx, 0, 0, 18, 18, "#FFF9E9");
  ctx.beginPath();
  ctx.moveTo(-10, 7);
  ctx.lineTo(-13, -7);
  ctx.lineTo(-5, -3);
  ctx.lineTo(0, -10);
  ctx.lineTo(5, -3);
  ctx.lineTo(13, -7);
  ctx.lineTo(10, 7);
  ctx.closePath();
  ctx.fillStyle = "#FFC94F";
  ctx.strokeStyle = "#9F651D";
  ctx.lineWidth = 1.6;
  ctx.fill();
  ctx.stroke();
  for (const [dx, dy] of [[-13, -7], [0, -10], [13, -7]]) {
    ellipse(ctx, dx, dy, 2.4, 2.4, "#E6A43C");
  }
  ctx.restore();
}

function drawTradeLotOutline(m, style, selected, pulse) {
  ctx.save();
  ctx.globalAlpha = pulse;
  rrOn(ctx, m.x + 2.5, m.y + 2.5, m.w - 5, m.h - TILE_LIP - 3, 10);
  ctx.strokeStyle = selected ? style.edge : "#FFFDF5";
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.strokeStyle = style.color;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

function drawTradeLotBadge(m, style) {
  const x = m.x + m.w - 16;
  const y = m.y + 16;
  ellipse(ctx, x, y + 2, 14, 14, "rgba(61,36,16,.24)");
  ellipse(ctx, x, y, 14, 14, "#FFFDF5");
  ellipse(ctx, x, y, 12, 12, style.color);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = '900 18px "PingFang SC", -apple-system, sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(style.label, x, y);
}

function drawFullRibbon(x, y, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(frameInvX * scale, scale);
  ctx.fillStyle = "#BD4938";
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(side * 14, 20);
    ctx.lineTo(side * 9, 18);
    ctx.lineTo(side * 6, 22);
    ctx.closePath();
    ctx.fill();
  }
  ellipse(ctx, 0, 0, 18, 17, "#B9802B");
  ellipse(ctx, 0, -1, 16, 15, "#FFE6A0");
  ctx.fillStyle = "#713E14";
  ctx.font = '900 12px "PingFang SC", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("满级", 0, 0);
  ctx.restore();
}

let boardSnapshot = null;
let buildSnapshot = null;

function getBoardSnapshot(game) {
  if (boardSnapshot?.game === game) return boardSnapshot;
  const placedShops = game?.placedShops || {};
  const ownedMap = getOwnedLotMap();
  const { activeChains, chainByLotId } = buildActiveChains(placedShops);
  boardSnapshot = { game, placedShops, ownedMap, activeChains, chainByLotId };
  return boardSnapshot;
}

function getBuildOptions(game, shopId) {
  if (buildSnapshot?.game === game && buildSnapshot.shopId === shopId) return buildSnapshot;
  const previews = new Map();
  let bestLotId = null;
  if (shopId) {
    for (const id of game.ownLotIds || []) {
      const preview = previewBuild(id, shopId);
      if (!preview) continue;
      previews.set(id, preview);
      const best = bestLotId === null ? null : previews.get(bestLotId);
      const isBetter = !best
        || preview.delta > best.delta
        || (preview.delta === best.delta && Number(preview.overflowsCap) < Number(best.overflowsCap))
        || (preview.delta === best.delta && preview.overflowsCap === best.overflowsCap && preview.count > best.count)
        || (preview.delta === best.delta && preview.overflowsCap === best.overflowsCap && preview.count === best.count && id < bestLotId);
      if (isBetter) {
        bestLotId = id;
      }
    }
  }
  buildSnapshot = { game, shopId, previews, bestLotId };
  return buildSnapshot;
}

// ============================================================
// SILKY 60/120FPS RENDER LOOP
// ============================================================
function drawFrame(now) {
  rafId = requestAnimationFrame(drawFrame);
  if (!canvas || !ctx || state.screen !== "game") return;

  if (!staticCanvas) rebuildStaticWorld();

  const safe = getSafeBoardRect();
  const fit = getFitScales(safe);
  const fitScale = fit.sy;
  frameInvX = fit.invX;
  const dt = Math.min(0.05, Math.max(0.004, (now - lastFrame) / 1000));
  lastFrame = now;

  const target = districtCamera(safe, fit);
  const cameraEase = reducedMotion ? 1 : 1 - Math.exp(-15 * dt);
  cam.x += (target.x - cam.x) * cameraEase;
  cam.y += (target.y - cam.y) * cameraEase;
  cam.zoom += (target.zoom - cam.zoom) * cameraEase;

  if (Math.abs(camImpactY) > 0.05) {
    camImpactY *= Math.pow(0.001, dt);
  } else {
    camImpactY = 0;
  }

  const pct = Math.round(target.zoom * 100);
  if (pct !== lastZoomPct) {
    lastZoomPct = pct;
    callbacks.onZoomChange?.(pct);
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#95C35B";
  ctx.fillRect(0, 0, viewW, viewH);

  // Full-bleed lush sunlit AC grass island & edge trees covering the entire viewport with zero tiling seams!
  const island = loadImage(ISLAND_SRC);
  if (island?.naturalWidth) {
    const bgZoom = 1 + (cam.zoom - 1) * 0.25;
    const fit = Math.max(viewW / island.naturalWidth, viewH / island.naturalHeight) * bgZoom;
    const bw = island.naturalWidth * fit;
    const bh = island.naturalHeight * fit;
    const parX = clamp((WORLD_W / 2 - cam.x) * fitScale * 0.18, -(bw - viewW) / 2, (bw - viewW) / 2);
    const parY = clamp((WORLD_H / 2 - cam.y) * fitScale * 0.18, -(bh - viewH) / 2, (bh - viewH) / 2);
    ctx.drawImage(island, (viewW - bw) / 2 + parX, (viewH - bh) / 2 + parY, bw, bh);
    ctx.fillStyle = "rgba(246, 195, 132, .22)";
    ctx.fillRect(0, 0, viewW, viewH);
  }

  const scaleX = fit.sx * cam.zoom;
  const scaleY = fit.sy * cam.zoom;
  boardProjection = projectBoard(safe, scaleX, scaleY);
  ctx.save();
  ctx.translate(boardProjection.x, boardProjection.y);
  ctx.scale(scaleX, scaleY);

  ctx.drawImage(staticCanvas, 0, 0, WORLD_W, WORLD_H);
  if (!reducedMotion) {
    drawPondKoiAndRipples(ctx, now);
    drawButterflies(ctx, now);
  }
  updateYearLight(now, state.game?.round ?? 1);
  drawStoneLanternGlows(ctx, now);
  drawPaifangLanterns(ctx, now);

  // Focused district subtle golden frame
  if (state.zoomedDistrictId && districtRects[state.zoomedDistrictId]) {
    const dr = districtRects[state.zoomedDistrictId];
    ctx.strokeStyle = "rgba(245, 190, 58, 0.34)";
    ctx.lineWidth = 9;
    rrOn(ctx, dr.x, dr.y, dr.w, dr.h, 18);
    ctx.stroke();
    ctx.strokeStyle = "#F5BE3A";
    ctx.lineWidth = 3.2;
    ctx.stroke();
  }

  const game = state.game;
  const { ownedMap, placedShops, activeChains, chainByLotId } = getBoardSnapshot(game);
  const tradeMapPickActive = state.tradeMapPick?.active;

  const draftSet = new Set(game?.phase === "building-draft" ? (game.buildingCards || []) : []);
  const keptSet = game?.phase === "building-draft"
    ? (game.buildingConfirmed ? new Set(game.keptBuildingIds || []) : state.selectedDeedKeeps)
    : new Set();
  const ownSet = new Set(game?.ownLotIds || []);
  const adjacent = new Map();
  const deedLinks = [];
  if (game?.phase === "building-draft" && !game.buildingConfirmed && !tradeMapPickActive) {
    for (const id of draftSet) {
      for (const target of LOT_NEIGHBORS.get(id) || []) {
        const own = ownSet.has(target);
        if (!own && !draftSet.has(target)) continue;
        if (own || !adjacent.has(id)) adjacent.set(id, { own });
        if (own || id < target) deedLinks.push({ id, target, own });
      }
    }
  }
  const shopTool = activeShopTool();
  const hoverId = externalDragShopId ? externalDragLotId : hoveredLotId;
  const { previews, bestLotId } = getBuildOptions(game, shopTool);
  const previewId = previews.has(hoverId) ? hoverId : (!hoverId && !externalDragShopId ? bestLotId : null);
  const hoverPreview = previews.get(previewId);
  const highlightedPlayerId = state.highlightedPlayerId || null;
  const hoveredShop = placedShops[hoverId];
  const linkedShopId = !shopTool && !highlightedPlayerId ? hoveredShop?.id : null;
  const linkedOwnerId = linkedShopId ? ownedMap.get(hoverId)?.playerId : null;

  const draftFocusActive = game?.phase === "building-draft" && !game.buildingConfirmed && !tradeMapPickActive && draftSet.size > 0;
  const tradeFocusIds = !highlightedPlayerId ? getTradeFocusIds() : null;

  const draftTheme = resolveDraftTheme();

  for (const m of orderedLots) {
    const owner = ownedMap.get(m.id);
    const palette = PLAYER_PALETTE[owner?.color];
    const shop = placedShops[m.id];
    const isCandidate = draftSet.has(m.id);
    const isKept = keptSet.has(m.id);
    const isBuildable = previews.has(m.id);
    const isPreview = previewId === m.id;
    const isHover = hoverId === m.id;
    const isLocated = state.locatedLotId === m.id;
    const isUnselectedCandidate = isCandidate && !isKept && !game?.buildingConfirmed;
    const isTradeFocusOwner = Boolean(tradeFocusIds && owner && tradeFocusIds.has(owner.playerId));
    const isTradeDimmedOwner = Boolean(tradeFocusIds && owner && !tradeFocusIds.has(owner.playerId) && !isHover && !isLocated);
    const backgroundOwner = draftFocusActive && owner && owner.playerId !== state.playerId &&
      owner.playerId !== highlightedPlayerId && !isHover && !isLocated;

    let shakeX = 0;
    const sh = shakeAnims.get(m.id);
    if (sh) {
      const u = (now - sh.start) / 220;
      if (u >= 1) shakeAnims.delete(m.id);
      else shakeX = Math.sin(u * Math.PI * 5) * 6 * (1 - u);
    }

    const x = m.x + shakeX;
    const y = m.y;

    const isSingleShop = shop && chainByLotId.get(m.id)?.ids.length === 1;
    if (!shop) {
      if (isKept) {
        drawLotGlaze(x, y, draftTheme, .94, .44);
      } else if (isUnselectedCandidate) {
        drawCandidateLot(x, y, m.w, m.h, now, isHover, draftTheme);
      } else if (isBuildable) {
        drawLotGlaze(x, y, BUILD_GLAZE, .64, .24);
      } else if (palette) {
        const tintAlpha = isTradeFocusOwner ? .25 : isTradeDimmedOwner ? .10 : backgroundOwner ? .12 : .18;
        drawLotGlaze(x, y, palette, .76, tintAlpha);
      } else if (draftFocusActive || tradeFocusIds) {
        // Soft creamy veil to gently recede non-focus empty lots during deed draft or trade map inspection.
        ctx.save();
        rrOn(ctx, x + 2, y + 2, TILE_W - 4, TILE_H - TILE_LIP - 3, 11);
        ctx.fillStyle = tradeFocusIds ? "rgba(255, 252, 244, 0.36)" : "rgba(255, 252, 244, 0.34)";
        ctx.fill();
        ctx.restore();
      }
    } else if (isSingleShop) {
      ctx.save();
      ctx.globalAlpha = shopOpacity(shop.ownerId);
      drawSingleShopBase(x + 1.5, y + 1.5, palette);
      ctx.restore();
    }

    if (owner && !shop) {
      const color = palette?.hex || "#D98977";
      ctx.save();
      if (highlightedPlayerId && owner.playerId !== highlightedPlayerId) ctx.globalAlpha = .55;
      else if (isTradeDimmedOwner) ctx.globalAlpha = .42;
      else if (backgroundOwner) ctx.globalAlpha = .78;
      drawTerritoryFlag(ctx, x, y, color);
      rrOn(ctx, x + 1.5, y + 1.5, m.w - 3, m.h - TILE_LIP - 2, 10);
      ctx.strokeStyle = color;
      ctx.lineWidth = isTradeFocusOwner ? 3 : 2.6;
      ctx.stroke();
      ctx.restore();
    }

    if (!isUnselectedCandidate && (isKept || isBuildable || isHover)) {
      rrOn(ctx, x + 2, y + 2, m.w - 4, m.h - TILE_LIP - 3, 10.5);
      ctx.strokeStyle = isKept ? draftTheme.edge
        : isBuildable ? (isPreview ? "#BA8041" : "rgba(170,113,64,.65)")
          : palette?.hex || "rgba(124,95,61,.55)";
      ctx.lineWidth = isPreview || isKept ? 3.2 : 2;
      ctx.stroke();
    }

    const playerFocus = highlightedPlayerId && owner?.playerId === highlightedPlayerId;
    const sameIndustry = !highlightedPlayerId && shop && owner?.playerId === state.playerId && shop.id === shopTool;
    const hoverChain = shop && linkedShopId === shop.id && owner?.playerId === linkedOwnerId;
    if (playerFocus || sameIndustry || hoverChain) {
      ctx.save();
      ctx.globalAlpha = reducedMotion ? .75 : .62 + .18 * Math.sin(now * .006 + m.id * .2);
      ctx.strokeStyle = playerFocus ? palette?.hex || "#FFD24D" : "#D8B75C";
      ctx.lineWidth = playerFocus ? 4 : 3;
      rrOn(ctx, x + 1, y + 1, m.w - 2, m.h - TILE_LIP, 11);
      ctx.stroke();
      ctx.restore();
    }

    const adjacency = adjacent.get(m.id);
    if (adjacency) {
      const breathing = reducedMotion ? 1 : 1 + Math.sin(now / 280 + m.id) * .08;
      drawDraftAdjacencyStar(x + 14, y + 14, 9 * breathing, adjacency.own, draftTheme);
    }

    if (isLocated) {
      ctx.strokeStyle = "rgba(232, 93, 79, 0.35)";
      ctx.lineWidth = 10;
      rrOn(ctx, x - 2, y - 2, m.w + 4, m.h + 1, 14);
      ctx.stroke();
      ctx.strokeStyle = "#E85D4F";
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    if (!shop) {
      ctx.save();
      ctx.translate(x + m.w / 2, y + m.h / 2);
      ctx.scale(frameInvX, 1);
      ctx.font = LOT_FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (isUnselectedCandidate || isKept || isTradeFocusOwner) {
        ctx.fillStyle = "#3B2209";
      } else if ((draftFocusActive || tradeFocusIds) && !owner) {
        ctx.fillStyle = "rgba(95, 72, 50, 0.44)";
      } else if (isTradeDimmedOwner) {
        ctx.fillStyle = "rgba(95, 72, 50, 0.50)";
      } else {
        ctx.fillStyle = owner ? "#4D3620" : "#5F4832";
      }
      ctx.fillText(String(m.id), 0, 0);
      ctx.restore();
    }

    if (isKept) {
      const bx = x + m.w - 15;
      const by = y + 13;
      ellipse(ctx, bx, by + 2.5, 12, 12, draftTheme.deep);
      ellipse(ctx, bx, by, 12, 12, "#FFFDF5");
      ellipse(ctx, bx, by - .3, 9.8, 9.8, draftTheme.edge);
      ctx.fillStyle = "#FFFDE8";
      ctx.font = "900 14px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("✓", bx, by + .5);
    } else if (isUnselectedCandidate) {
      const bx = x + m.w - 15;
      const by = y + 13;
      ellipse(ctx, bx, by + 2, 12, 12, draftTheme.shadow);
      ellipse(ctx, bx, by, 12, 12, draftTheme.edge);
      ellipse(ctx, bx, by, 9.6, 9.6, "#FFFFFF");
      ctx.save();
      ctx.strokeStyle = draftTheme.deep;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(bx - 4, by);
      ctx.lineTo(bx + 4, by);
      ctx.moveTo(bx, by - 4);
      ctx.lineTo(bx, by + 4);
      ctx.stroke();
      ctx.restore();
    }
  }

  for (const { id, target, own } of deedLinks) {
    const from = centers[id];
    const to = centers[target];
    if (!from || !to) continue;
    const color = own ? draftTheme.edge : draftTheme.link;
    const y1 = from.y + 12;
    const y2 = to.y + 12;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(from.x, y1);
    ctx.lineTo(to.x, y2);
    ctx.lineCap = "round";
    ctx.lineWidth = 7;
    ctx.strokeStyle = "rgba(247, 255, 250, .82)";
    ctx.stroke();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = color;
    ctx.stroke();
    ellipse(ctx, from.x, y1, 3.5, 3.5, color);
    ellipse(ctx, to.x, y2, 3.5, 3.5, color);
    ctx.restore();
  }

  if (hoverPreview?.count >= 2) {
    ctx.save();
    ctx.globalAlpha = reducedMotion ? .7 : .62 + .18 * Math.sin(now * .008);
    ctx.strokeStyle = hoverPreview.full ? "#FFD24D" : "#7BD8A8";
    ctx.lineWidth = 4.2;
    for (const id of hoverPreview.mergedIds) {
      const m = lotMeta[id];
      if (!m) continue;
      rrOn(ctx, m.x + 1, m.y + 1, m.w - 2, m.h - TILE_LIP, 10);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (hoverPreview && hoverPreview.adjSame.length > 0) {
    ctx.save();
    ctx.strokeStyle = "#FFE169";
    ctx.lineWidth = 5.5;
    ctx.setLineDash([10, 8]);
    ctx.lineDashOffset = -(now * 0.05);
    const a = centers[previewId];
    for (const nid of hoverPreview.adjSame) {
      const b = centers[nid];
      ctx.beginPath();
      ctx.moveTo(a.x, a.y + 4);
      ctx.lineTo(b.x, b.y + 4);
      ctx.stroke();
    }
    ctx.restore();
  }

  revealBursts = revealBursts.filter(burst => {
    if (now < burst.start) return true;
    const center = centers[burst.id];
    if (center) {
      addRipple({ x: center.x, y: center.y, color: burst.color, start: now, maxR: 45 });
      spawnSparkles(center.x, center.y, 5, "#FFDA76");
      playSfx("place");
    }
    return false;
  });

  // 5. Expanding placement & upgrade ripples
  drawPlacementRipples(ctx, now);

  drawMergedChainFoundations(activeChains, ownedMap, placedShops);

  // Draw shop sprites back to front.
  for (const m of orderedLots) {
    const shop = placedShops[m.id];
    if (!shop) continue;
    const chain = chainByLotId.get(m.id);
    const cx = m.x + m.w / 2;
    const baseY = m.y + TILE_H - 7;
    let liftY = 0;
    let sx = 1;
    let sy = 1;

    const anim = dropAnims.get(m.id);
    if (anim) {
      const u = reducedMotion ? 1 : (now - anim.start) / 380;
      if (u >= 1) {
        dropAnims.delete(m.id);
      } else if (u < 0.36) {
        const p = u / 0.36;
        liftY = -42 * (1 - p * p);
        sx = 0.88 + 0.12 * p;
        sy = 1.14 - 0.14 * p;
      } else {
        const p = (u - 0.36) / 0.64;
        const bounce = Math.sin(p * Math.PI * 2.2) * Math.exp(-p * 3.4);
        sx = 1 + 0.18 * bounce;
        sy = 1 - 0.15 * bounce;
        liftY = -Math.max(0, bounce) * 10;
      }
    }

    // Staggered BFS cascade jump when a neighbor upgrades the chain!
    const wave = waveAnims.get(m.id);
    if (wave && (reducedMotion || now >= wave.start)) {
      const u = reducedMotion ? 1 : (now - wave.start) / 360;
      if (u >= 1) {
        waveAnims.delete(m.id);
      } else {
        const jump = Math.sin(u * Math.PI);
        liftY -= jump * 18;
        sx *= 1 + Math.sin(u * Math.PI * 2) * 0.1 * (1 - u);
        sy *= 1 - Math.sin(u * Math.PI * 2) * 0.08 * (1 - u);
      }
    }

    const info = SHOP_BY_ID[shop.id] || shop;
    const hoverLift = hoverId === m.id ? -3.5 : 0;
    const landmark = chain?.hasLandmark && loadImage(info.landmark);
    if (!landmark?.naturalWidth || !chain.coreIds.has(m.id)) {
      const scale = chainCelebrationScale(chain, now);
      const isSingle = chain?.ids.length === 1;
      const sprite = isSingle && loadImage(info.image);
      const singleShopHeight = TILE_H - TILE_LIP - SINGLE_SHOP_BAND_H - 5;
      const width = isSingle ? Math.min(TILE_W * .72, sprite?.naturalHeight
        ? singleShopHeight * sprite.naturalWidth / sprite.naturalHeight : TILE_W * .72)
        : chain?.ids.length >= 4 ? TILE_W * (chain.hasLandmark ? .88
          : chain.heroId === m.id ? 1.02 : .94)
          : ROW_SHOP_WIDTH * .94;
      const spriteBaseY = isSingle ? m.y + TILE_H - TILE_LIP - SINGLE_SHOP_BAND_H - 2 : baseY;
      ctx.save();
      ctx.globalAlpha = shopOpacity(shop.ownerId);
      ellipse(ctx, cx, spriteBaseY - 2, width * .38, isSingle ? 3 : 6.5, "rgba(56,40,22,.20)");
      if (yearLightMix[2] > .002) {
        ellipse(ctx, cx, spriteBaseY - 2, width * .38, isSingle ? 3 : 6.5,
          `rgba(163,81,40,${.16 * yearLightMix[2]})`);
      }
      drawSprite(info.image, cx, spriteBaseY + liftY + hoverLift, width, 1,
        sx * scale, sy * scale, isSingle ? 1 : SHOP_ANCHOR);
      ctx.restore();
    } else if (chain.heroId === m.id) {
      chain.landmarkMotion = { liftY, hoverLift, sx, sy };
    }
  }

  for (const chain of activeChains) {
    if (!chain.hasLandmark) continue;
    const info = SHOP_BY_ID[chain.shopId];
    const image = loadImage(info?.landmark);
    if (!image?.naturalWidth) continue;
    const coreW = chain.coreMaxX - chain.coreMinX;
    const coreH = chain.coreMaxY - chain.coreMinY;
    const aspect = image.naturalHeight ? image.naturalWidth / image.naturalHeight : .9;
    const landmarkWidth = Math.min(coreW * 1.02, coreH * .98 * aspect);
    const fading = chain.northGuardIds.some(id => id === hoverId || id === previewId ||
      id === externalDragLotId || draftSet.has(id));
    const { liftY = 0, hoverLift = 0, sx = 1, sy = 1 } = chain.landmarkMotion || {};
    const drawnH = landmarkWidth / aspect;
    const baseY = drawnH < coreH
      ? Math.min(chain.coreMaxY - 4, chain.coreMinY + (coreH - drawnH) / 2 + drawnH * LANDMARK_ANCHOR)
      : chain.landmarkBaseY;
    const scale = chainCelebrationScale(chain, now);
    ctx.save();
    ctx.globalAlpha = shopOpacity(placedShops[chain.heroId]?.ownerId);
    drawLandmarkFootprint(chain.landmarkX, baseY, landmarkWidth);
    if (chain.full) {
      ctx.save();
      ctx.globalAlpha *= reducedMotion ? .14 : .14 + .07 * Math.sin(now * .003);
      const glow = ctx.createRadialGradient(chain.landmarkX, baseY - drawnH * .5, 2,
        chain.landmarkX, baseY - drawnH * .5, landmarkWidth * .7);
      glow.addColorStop(0, "#FFE9A2");
      glow.addColorStop(1, "rgba(255,210,77,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(chain.landmarkX - landmarkWidth, baseY - landmarkWidth * 1.4,
        landmarkWidth * 2, landmarkWidth * 1.5);
      ctx.restore();
    }
    drawSprite(info.landmark, chain.landmarkX, baseY + liftY + hoverLift,
      landmarkWidth, fading ? .42 : 1, sx * scale, sy * scale, LANDMARK_ANCHOR);
    ctx.restore();
    chain.landmarkMotion = null;
  }

  drawChainFestoonGarlands(ctx, loadImage, activeChains, now,
    (chain) => shopOpacity(placedShops[chain.heroId]?.ownerId));

  if (hoverPreview) {
    const m = lotMeta[previewId];
    const cx = centers[previewId].x;
    const baseY = m.y + TILE_H - 10;
    const bob = Math.sin(now * .007) * 2.5;
    ellipse(ctx, cx, baseY - 4, TILE_W * .38, 10, "rgba(255,219,128,.42)");
    drawSprite(SHOP_BY_ID[shopTool].image, cx, baseY + bob, TILE_W * .82, .76, 1, 1, .95);
    for (let i = 0; i < 4; i += 1) {
      const x = cx + (i % 2 ? 1 : -1) * (34 + i * 2);
      const y = m.y - 6 + i * 16;
      const r = 4.2 + 2 * Math.sin(now * .008 + i * 2.2);
      ctx.fillStyle = i % 2 ? "#FFFBE0" : "#FFE58C";
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.quadraticCurveTo(x + 1, y - 1, x + r, y);
      ctx.quadraticCurveTo(x + 1, y + 1, x, y + r);
      ctx.quadraticCurveTo(x - 1, y + 1, x - r, y);
      ctx.quadraticCurveTo(x - 1, y - 1, x, y - r);
      ctx.fill();
    }
  }

  // 7. Ambient Living Shop Particles (steam, petals, bubbles, golden glints on 3+ / complete chains)
  drawYearLight(ctx);
  drawPayoutHighlights(ctx, now, game?.phase);
  drawShopParticles(ctx, now, activeChains);

  const tradeBadges = [];
  if (tradeMapPickActive) {
    const offerLots = state.tradeDraft?.offerLots;
    const requestLots = state.tradeDraft?.requestLots;
    const tradeTargetId = state.tradeDraft?.targetId;
    const pulse = reducedMotion ? .85 : .77 + .21 * Math.sin(now * .007);
    for (const [id, owner] of ownedMap) {
      const m = lotMeta[id];
      if (!m || !owner?.playerId) continue;
      const isMine = owner.playerId === state.playerId;
      if (!isMine && owner.playerId !== tradeTargetId) continue;
      const style = isMine ? TRADE_OFFER_STYLE : TRADE_REQUEST_STYLE;
      const selected = (isMine ? offerLots : requestLots)?.has(id);
      drawTradeLotOutline(m, style, selected, selected ? 1 : pulse);
      if (selected) tradeBadges.push({ m, style });
    }
  }

  for (const chain of activeChains) {
    const owner = ownedMap.get(chain.ids[0]);
    const palette = PLAYER_PALETTE[owner?.color];
    const alpha = shopOpacity(placedShops[chain.heroId]?.ownerId);
    if (chain.ids.length === 1) {
      const m = lotMeta[chain.ids[0]];
      ctx.save();
      ctx.globalAlpha = alpha;
      if (m) drawSingleShopBand(m.x + 1.5, m.y + 1.5, m.id, SHOP_BY_ID[chain.shopId]?.name || chain.name, chain.maxSize, palette);
      ctx.restore();
      continue;
    }
    const ownerColor = palette?.hex;
    const fading = chain.hasLandmark && chain.northGuardIds.some(id =>
      id === hoverId || id === previewId || id === externalDragLotId || draftSet.has(id));
    const compact = chain.coreRect.cols === 1;
    const ratio = `${chain.ids.length}/${chain.maxSize}`;
    drawChainPlaque(compact ? chain.name : `${chain.name} · ${ratio}`,
      compact ? `${ratio} · ¥${chain.income}万` : (chain.full ? `满级 · ¥${chain.income}万/年` : `¥${chain.income}万/年`),
      chain.plaqueX, chain.plaqueY, {
        ownerColor, shopId: chain.shopId, full: chain.full, compact,
        alpha: alpha * (fading ? .45 : 1),
        coreMinX: chain.coreMinX, coreMaxX: chain.coreMaxX,
        coreMinY: chain.coreMinY, coreMaxY: chain.coreMaxY,
      });
    if (chain.full) {
      const topRight = lotMeta[chain.gridIds.get(`${chain.coreRect.r0},${chain.coreRect.c1}`)] || lotMeta[chain.heroId];
      ctx.save();
      ctx.globalAlpha = alpha * (fading ? .45 : 1);
      drawCrownBadge(topRight.x + TILE_W - 15,
        topRight.y + (chain.hasLandmark ? 17 : 12) + (reducedMotion ? 0 : Math.sin(now * .005) * 2), .76);
      if (chain.hasLandmark) {
        const bottomRight = lotMeta[chain.gridIds.get(`${chain.coreRect.r1},${chain.coreRect.c1}`)];
        drawFullRibbon(bottomRight.x + TILE_W - 17, bottomRight.sortY - 19, .78);
      }
      ctx.restore();
    }
  }

  if (!reducedMotion) drawBirds(ctx, now, true);

  const incomingTrade = state.incomingTradePeek.active && state.incomingTrade;
  if (incomingTrade) {
    const pulse = reducedMotion ? 1 : .84 + .16 * Math.sin(now * .007);
    for (const [side, style] of [
      [incomingTrade.offer, INCOMING_TRADE_GAIN_STYLE],
      [incomingTrade.request, TRADE_OFFER_STYLE],
    ]) {
      for (const id of side.lots || []) {
        const m = lotMeta[id];
        if (!m) continue;
        drawTradeLotOutline(m, style, true, pulse);
        tradeBadges.push({ m, style });
      }
    }
  }

  for (const { m, style } of tradeBadges) drawTradeLotBadge(m, style);

  if (!tradeMapPickActive) {
    for (const [lotId, preview] of previews) {
      if (preview.count < 2 && lotId !== previewId) continue;
      const m = lotMeta[lotId];
      if (!m) continue;
      const chain = preview.full
        ? `满级${preview.size}/${preview.size} `
        : preview.overflowsCap && preview.count === 1
          ? `已满${preview.size}·新店 `
          : preview.count >= 2
            ? `${preview.count}/${preview.size}连 `
            : `1/${preview.size} `;
      const gain = preview.delta >= 0 ? `+¥${preview.delta}` : `−¥${Math.abs(preview.delta)}`;
      drawCreamPill(`${chain}${gain}万`, centers[lotId].x, m.y + 3, 15, 23, !preview.full);
    }
  }

  if (!tradeMapPickActive && !hoverPreview && hoverId && lotMeta[hoverId]) {
    const m = lotMeta[hoverId];
    const owner = ownedMap.get(m.id);
    const shop = placedShops[m.id];
    let text = "";
    let bg = "rgba(56, 42, 26, 0.94)";
    let fg = "#FFF9EC";
    if (draftSet.has(m.id) && !game?.buildingConfirmed) {
      const hint = adjacent.get(m.id);
      const isKept = keptSet.has(m.id);
      text = `#${m.id} ${isKept ? "已选保留" : "候选地契"}${hint ? (hint.own ? " · 邻接已有地块（推荐保留）" : " · 与其他候选地相连") : "（点击保留）"}`;
      bg = isKept ? draftTheme.deep : draftTheme.soft;
      fg = isKept ? "#FFFFFF" : draftTheme.deep;
    } else if (shop) {
      const chain = chainByLotId.get(m.id);
      const maxSize = chain?.maxSize || shop.size || SHOP_BY_ID[shop.id]?.size || 3;
      text = `#${m.id} ${shop.ownerName}·${shop.name} ${chain.ids.length}/${maxSize}${chain.full ? "满级" : "连"} · ¥${chain.income}万/年`;
    } else if (owner && owner.playerId !== state.playerId) {
      text = `#${m.id} ${owner.name}空地 · 点击可发起交易`;
      bg = "#4682E4";
    }

    if (text) {
      ctx.font = "800 14px -apple-system,'PingFang SC',sans-serif";
      const tw = ctx.measureText(text).width + 20;
      const tx = clamp(m.x + m.w / 2, tw / 2 + 10, WORLD_W - tw / 2 - 10);
      const ty = Math.max(26, m.y - 22);
      ctx.fillStyle = "rgba(28, 20, 10, 0.24)";
      rrOn(ctx, tx - tw / 2, ty - 11, tw, 28, 14);
      ctx.fill();
      ctx.fillStyle = bg;
      ctx.strokeStyle = "rgba(255, 250, 232, 0.88)";
      ctx.lineWidth = 2;
      rrOn(ctx, tx - tw / 2, ty - 14, tw, 28, 14);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = fg;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, tx, ty + 0.5);
    }
  }

  // 11. Celebration Sparkles & Floating Callouts
  drawFeedback(ctx, now, game?.phase);

  drawDistrictSigns();

  const lightX = WORLD_W * .16;
  const lightY = WORLD_H * .13;
  const sunlight = ctx.createRadialGradient(lightX, lightY, 0, lightX, lightY, WORLD_W);
  sunlight.addColorStop(0, "rgba(255, 249, 214, 0.10)");
  sunlight.addColorStop(1, "rgba(255, 249, 214, 0)");
  ctx.fillStyle = sunlight;
  ctx.fillRect(cam.x - safe.safeCenterX / scaleX, cam.y - (safe.safeCenterY + camImpactY) / scaleY,
    viewW / scaleX, viewH / scaleY);
  if (!reducedMotion) {
    drawMeadowBreeze(ctx, now);
    drawBirds(ctx, now, false);
  }
  ctx.restore();

  // Screen-space cards are drawn after the world transform is removed.
  dealCards = dealCards.filter(card => {
    const u = (now - card.start) / 380;
    if (u < 0) return true;
    if (u >= 1) {
      const center = centers[card.id];
      if (center) addRipple({ x: center.x, y: center.y, color: "#FFD56B", start: now, maxR: 38 });
      playSfx("clack");
      return false;
    }
    const to = worldToScreen(centers[card.id].x, centers[card.id].y);
    const x = viewW / 2 + (to.x - viewW / 2) * u;
    const y = viewH + (to.y - viewH) * u - Math.sin(u * Math.PI) * 38;
    ctx.save(); ctx.translate(x, y); ctx.rotate((1 - u) * -.42);
    paintRoundRect(ctx, -12, -15, 24, 30, 4, "#FFE6A2");
    ctx.strokeStyle = "#A97834"; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.fillStyle = "#A97834"; ctx.fillRect(-6, -6, 12, 1.5); ctx.fillRect(-6, -1, 9, 1.5);
    ctx.restore(); return true;
  });
  shopCards = shopCards.filter(card => {
    const u = (now - card.start) / 460;
    if (u < 0) return true;
    if (u >= 1) {
      const button = document.querySelector("#dockToggleButton");
      button?.classList.add("is-receiving");
      if (button) setTimeout(() => button.classList.remove("is-receiving"), 320);
      if (card.last) playSfx("place");
      return false;
    }
    const button = document.querySelector("#dockToggleButton");
    const br = button?.getBoundingClientRect();
    const vr = viewportEl?.getBoundingClientRect();
    const tx = br && vr ? br.left + br.width / 2 - vr.left : 54;
    const ty = br && vr ? br.top + br.height / 2 - vr.top : viewH - 22;
    const x = viewW / 2 + (tx - viewW / 2) * u;
    const y = viewH * .22 + (ty - viewH * .22) * u - Math.sin(u * Math.PI) * 34;
    ctx.save();
    ellipse(ctx, x, y, 16, 16, "#FFF6DB");
    ctx.strokeStyle = SHOP_BY_ID[card.id]?.accent || "#D49A3A"; ctx.lineWidth = 2; ctx.stroke();
    const im = loadImage(card.image);
    if (im?.naturalWidth) ctx.drawImage(im, x - 13, y - 13, 26, 26);
    else drawShopBadge(card.id, x, y, 10);
    ctx.restore(); return true;
  });

  // 12. Screen-space golden coins flying up to HUD on annual settlement
  drawPayoutCoins(ctx, now, game?.phase);
}

function hitLotWorld(wx, wy) {
  for (const m of Object.values(lotMeta)) {
    if (wx >= m.x && wx <= m.x + m.w && wy >= m.y && wy <= m.y + m.h) return m;
  }
  return null;
}

function hitDistrictSignWorld(wx, wy, touch = false) {
  const { sx, sy } = getBoardProjection();
  const padX = touch ? 6 / sx : 0;
  const padY = touch ? 5 / sy : 0;
  return DISTRICTS.find(d => {
    const r = districtSignRects[d.id];
    return wx >= r.x - padX && wx <= r.x + r.w + padX &&
      wy >= r.y - padY && wy <= r.y + r.h + 3 + padY;
  }) || null;
}

function updateCursor() {
  if (!canvas) return;
  canvas.classList.toggle("is-dragging", Boolean(drag?.moved));
  const game = state.game;
  let interactive = false;
  if (hoveredLotId && game) {
    if (state.tradeMapPick?.active) interactive = getOwnedLotMap().has(hoveredLotId);
    else if (game.phase === "building-draft" && (game.buildingCards || []).includes(hoveredLotId)) interactive = true;
    else if (activeShopTool() && (game.ownLotIds || []).includes(hoveredLotId) && !game.placedShops?.[hoveredLotId]) interactive = true;
    else if (getOwnedLotMap().has(hoveredLotId)) interactive = true;
  }
  canvas.classList.toggle("is-pointer", !drag?.moved && (interactive || hoveredDistrictSignId !== null));
}

export function zoomAt() {
  resetBoardZoom();
}

export function toggleDistrictZoom(districtId) {
  if (!districtRects[districtId]) return;
  if (state.zoomedDistrictId === districtId) {
    resetBoardZoom();
    return;
  }
  state.zoomedDistrictId = districtId;
  hoveredLotId = null;
  hoveredDistrictSignId = null;
  if (overviewButton) overviewButton.hidden = false;
  if (reducedMotion) {
    const safe = getSafeBoardRect();
    Object.assign(cam, districtCamera(safe, getFitScales(safe)));
  }
}

export function resetBoardZoom() {
  state.zoomedDistrictId = null;
  state.zoomSelectMode = false;
  hoveredDistrictSignId = null;
  if (overviewButton) overviewButton.hidden = true;
  if (reducedMotion || state.screen !== "game") Object.assign(cam, overviewCamera);
}

export function applyBoardZoom() {
  syncCanvasSize();
}

export function triggerDealDeedsAnimation(lotIds = []) {
  if (reducedMotion || !canvas) return;
  const start = performance.now();
  lotIds.filter(id => centers[Number(id)]).slice(0, 24).forEach((id, i) => {
    dealCards.push({ id: Number(id), start: start + i * 55 });
  });
}

export function triggerRevealLotsAnimation(lotIds = []) {
  if (reducedMotion || !canvas) return;
  const owned = getOwnedLotMap();
  const start = performance.now();
  lotIds.filter(id => centers[Number(id)]).slice(0, 16).forEach((id, i) => {
    const owner = owned.get(Number(id));
    revealBursts.push({ id: Number(id), color: PLAYER_PALETTE[owner?.color]?.hex || "#FFD56B", start: start + i * 45 });
  });
}

export function triggerDealShopsAnimation(shops = []) {
  if (reducedMotion || !canvas) return;
  const start = performance.now();
  const list = shops.filter(shop => shop?.id).slice(0, 20);
  list.forEach((shop, i) => {
    shopCards.push({ id: shop.id, image: shop.image || SHOP_BY_ID[shop.id]?.image,
      start: start + i * 75, last: i === list.length - 1 });
  });
}

export function locateLotOnBoard(lotId) {
  const id = Number(lotId);
  state.locatedLotId = id;
  clearTimeout(locateTimer);
  const m = lotMeta[id];
  if (m && state.zoomedDistrictId !== null && state.zoomedDistrictId !== m.districtId) {
    toggleDistrictZoom(m.districtId);
  }
  locateTimer = setTimeout(() => {
    state.locatedLotId = null;
  }, 2200);
}

export function previewDragAt(clientX, clientY, shopId) {
  externalDragShopId = shopId;
  if (!canvas) return null;
  const pt = clientToStage(clientX, clientY);
  if (pt.x < 0 || pt.x > viewW || pt.y < 0 || pt.y > viewH) {
    externalDragLotId = null;
    return null;
  }
  const w = screenToWorld(pt.x, pt.y);
  const m = hitLotWorld(w.x, w.y);
  externalDragLotId = m ? m.id : null;
  return m ? { lotId: m.id, preview: previewBuild(m.id, shopId) } : null;
}

export function dropShopAt(clientX, clientY, shopId) {
  let droppedLotId = null;
  if (canvas) {
    const pt = clientToStage(clientX, clientY);
    if (pt.x >= 0 && pt.x <= viewW && pt.y >= 0 && pt.y <= viewH) {
      const w = screenToWorld(pt.x, pt.y);
      const m = hitLotWorld(w.x, w.y);
      if (m) droppedLotId = m.id;
    }
  }
  externalDragShopId = null;
  externalDragLotId = null;
  if (droppedLotId) {
    callbacks.onDropShop?.(droppedLotId, shopId);
  }
}

export function clearDragPreview() {
  externalDragShopId = null;
  externalDragLotId = null;
}

function clearPlacementFeedback() {
  clearChainCelebrations();
  celebrationRail?.replaceChildren();
  dropAnims.clear();
  waveAnims.clear();
  camImpactY = 0;
}

function showChainCelebration(chain, newLandmark, now) {
  const name = chain.hasLandmark
    ? LANDMARK_NAMES[chain.shopId] || chain.name
    : `${chain.ids.length}连${chain.name}`;
  const message = document.createElement("div");
  message.className = "board-celebration";
  message.textContent = `${name} ${newLandmark ? "竣工落成" : "满级达成"} · 年收 ¥${formatMoney(chain.income)}`;
  celebrationRail?.append(message);
  setTimeout(() => message.remove(), 2600);
  startChainCelebration(chain, { x: chain.plaqueX, y: chain.coreMinY + 8 }, now);
}

function celebrateNewChains(previous, current, newlyPlacedIds, now) {
  const celebrated = new Set();
  const game = current.game;
  if (isTestMode || previous.game.round !== game.round || game.phase !== "shop-draft") return celebrated;

  const placedThisRound = new Set(game.placedThisRoundLots);
  const humanIds = new Set(state.room.players.filter((player) => !player.isBot).map((player) => player.id));
  const affectedChains = new Set();
  for (const id of newlyPlacedIds) {
    if (!placedThisRound.has(id) || !humanIds.has(current.placedShops[id]?.ownerId)) continue;
    for (const lotId of getShopComponentIds(current.placedShops, id)) {
      const chain = current.chainByLotId.get(lotId);
      if (chain) affectedChains.add(chain);
    }
  }

  for (const chain of affectedChains) {
    if (!chain.hasLandmark && !chain.full) continue;
    const ownerId = current.placedShops[chain.heroId]?.ownerId;
    const earlierChains = chain.ids.flatMap((id) => {
      const before = previous.placedShops[id];
      const earlier = previous.chainByLotId.get(id);
      return earlier && before.id === chain.shopId && before.ownerId === ownerId ? [earlier] : [];
    });
    const newLandmark = chain.hasLandmark && !earlierChains.some((earlier) => earlier.hasLandmark);
    const newlyFull = chain.full && !earlierChains.some((earlier) => earlier.full);
    if (!newLandmark && !newlyFull) continue;
    celebrated.add(chain);
    showChainCelebration(chain, newLandmark, now);
  }
  return celebrated;
}

export function renderBoardState() {
  const game = state.game;
  boardSnapshot = null;
  buildSnapshot = null;
  const roomCode = state.room?.code;
  if (!game || !roomCode) {
    placementSnapshot = null;
    disconnectedGame = undefined;
    clearPlacementFeedback();
    return;
  }
  // Local gestures can still render the old board while the seat is reconnecting.
  if (game === disconnectedGame) return;

  const current = getBoardSnapshot(game);
  const previous = placementSnapshot?.roomCode === roomCode ? placementSnapshot.board : null;
  const resuming = disconnectedGame !== undefined;
  disconnectedGame = undefined;
  placementSnapshot = { roomCode, board: current };
  if (!previous || resuming || game.round < previous.game.round) {
    clearPlacementFeedback();
    if (!previous || game.round < previous.game.round) resetBoardZoom();
    return;
  }
  const now = performance.now();
  const newlyPlacedIds = Object.keys(current.placedShops).map(Number)
    .filter((id) => !previous.placedShops[id] && centers[id]);
  if (!newlyPlacedIds.length) return;
  const celebrated = celebrateNewChains(previous, current, newlyPlacedIds, now);
  if (newlyPlacedIds.length > 2) return;

  const seenChains = new Set();
  for (const id of newlyPlacedIds) {
    const chain = current.chainByLotId.get(id);
    if (!chain) continue;
    const isCelebration = celebrated.has(chain);
    if (!reducedMotion && !isCelebration) dropAnims.set(id, { start: now });
    if (seenChains.has(chain)) continue;
    seenChains.add(chain);

    const shop = current.placedShops[id];
    const { maxSize, full, ids } = chain;
    const len = ids.length;
    playSfx(full ? "complete" : len >= 3 ? "upgrade" : "place");
    triggerHaptic(full ? "complete" : "place");
    if (reducedMotion || isCelebration) continue;
    const splitOverflow = len === 1 && getShopComponentIds(current.placedShops, id).length > maxSize;
    const x = ids.reduce((sum, lotId) => sum + centers[lotId].x, 0) / len;
    const y = Math.min(...ids.map((lotId) => lotMeta[lotId].y)) - 12;

    addRipple({
      x: centers[id].x,
      y: centers[id].y,
      color: full ? "#FFD048" : (len >= 3 ? "#E85D4F" : "#2DB082"),
      start: now,
      maxR: full ? 96 : (len >= 3 ? 78 : 56),
      wide: full || len >= 4,
    });

    if (len >= 2) {
      triggerChainWave(game.placedShops, id, now);
    }

    let label;
    if (full) {
      camImpactY = 3.2;
      spawnSparkles(centers[id].x, centers[id].y - 12, 22, "#FFD24D");
      spawnSparkles(centers[id].x, centers[id].y - 8, 10, "#FF8A7A");
      label = { text: `满级总店 · ${shop.name} ${len}/${maxSize}`, bg: "#A8261B", color: "#FFE999" };
    } else if (splitOverflow) {
      spawnSparkles(centers[id].x, centers[id].y - 6, 7, "#FFE6A3");
      label = { text: `已满${maxSize}连 · 另开${shop.name}分店`, bg: "#5B4326", color: "#FFF8E6" };
    } else if (len >= 4) {
      camImpactY = 2.4;
      spawnSparkles(centers[id].x, centers[id].y - 10, 16, "#FFD24D");
      label = { text: `旗舰升级 · ${shop.name} ${len}/${maxSize}`, bg: "#F0AE24", color: "#4E2B00" };
    } else if (len === 3) {
      camImpactY = 1.6;
      spawnSparkles(centers[id].x, centers[id].y - 8, 12, "#FFD24D");
      label = { text: `3/${maxSize}连旺铺 · ${shop.name}`, bg: "#269A6F", color: "#FFF" };
    } else if (len === 2) {
      spawnSparkles(centers[id].x, centers[id].y - 6, 9, "#8EF0C4");
      label = { text: `2/${maxSize}连合体 · ${shop.name}`, bg: "#2DB082", color: "#FFF" };
    } else {
      spawnSparkles(centers[id].x, centers[id].y - 6, 7, "#FFE6A3");
    }

    if (label) {
      showPlacementLabel(x, y, label, now);
    }
  }
}

function watchBoardReconnect() {
  const createSocket = window.io;
  if (typeof createSocket !== "function") return;
  // The bootstrap owns the socket. Observe its lifecycle on the first factory call.
  window.io = (...args) => {
    window.io = createSocket;
    const socket = createSocket(...args);
    socket.on("disconnect", () => {
      disconnectedGame = state.game;
      clearPlacementFeedback();
    });
    return socket;
  };
}

export function initBoardStructure(cbs = {}) {
  callbacks = cbs;
  canvas = document.querySelector("#boardCanvas");
  viewportEl = document.querySelector("#boardViewport");
  if (!canvas || !viewportEl) return;
  watchBoardReconnect();
  const controls = document.createElement("div");
  controls.className = "board-controls";
  overviewButton = document.createElement("button");
  overviewButton.type = "button";
  overviewButton.className = "board-control board-overview";
  overviewButton.textContent = "返回全图";
  overviewButton.hidden = true;
  overviewButton.addEventListener("click", () => {
    callbacks.onDismissPopover?.();
    resetBoardZoom();
  });
  controls.append(overviewButton);
  celebrationRail = document.createElement("div");
  celebrationRail.className = "board-celebrations";
  celebrationRail.setAttribute("role", "status");
  viewportEl.append(controls, celebrationRail);
  collapsedDock = document.querySelector("#rightDock .dock-collapsed");
  incomingTradePeekBarEl = document.querySelector("#incomingTradePeekBar");
  tradeMapPickBarEl = document.querySelector("#tradeMapPickBar");
  ctx = canvas.getContext("2d", { alpha: false });
  ctx.save();
  ctx.font = '900 13px "PingFang SC", -apple-system, sans-serif';
  for (const d of DISTRICTS) districtSignRects[d.id].w = clamp(Math.ceil(ctx.measureText(d.name).width) + 28, 88, 96);
  ctx.restore();
  preloadAssets();
  syncCanvasSize();

  if (typeof ResizeObserver === "function") {
    new ResizeObserver(syncCanvasSize).observe(viewportEl);
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button && e.button !== 0) return;
    callbacks.onDismissPopover?.();
    canvas.setPointerCapture?.(e.pointerId);
    const pt = clientToStage(e.clientX, e.clientY);
    if (!drag) drag = { start: pt, moved: false, pointers: new Set() };
    drag.pointers.add(e.pointerId);
    if (drag.pointers.size > 1) drag.moved = true;
  });

  const exceedsTapSlop = (pt, pointerType) =>
    Math.hypot(pt.x - drag.start.x, pt.y - drag.start.y) > (pointerType === "touch" ? 14 : 7);

  canvas.addEventListener("pointermove", (e) => {
    const pt = clientToStage(e.clientX, e.clientY);
    if (!drag) {
      const w = screenToWorld(pt.x, pt.y);
      const m = hitLotWorld(w.x, w.y);
      hoveredLotId = m ? m.id : null;
      hoveredDistrictSignId = m ? null : hitDistrictSignWorld(w.x, w.y)?.id ?? null;
      updateCursor();
      return;
    }
    if (drag.pointers.has(e.pointerId) && exceedsTapSlop(pt, e.pointerType)) drag.moved = true;
    updateCursor();
  });

  const endDrag = (e) => {
    if (!drag?.pointers.delete(e.pointerId)) return;
    const pt = clientToStage(e.clientX, e.clientY);
    if (e.type !== "pointerup" || exceedsTapSlop(pt, e.pointerType)) drag.moved = true;
    if (!drag.pointers.size) {
      const wasTap = !drag.moved;
      drag = null;
      if (wasTap) {
        const w = screenToWorld(pt.x, pt.y);
        const m = hitLotWorld(w.x, w.y);
        if (m) {
          const sp = worldToScreen(centers[m.id].x, m.y);
          callbacks.onLotClick?.(m.id, m.districtId, { screenX: sp.x, screenY: sp.y });
        } else {
          const sign = hitDistrictSignWorld(w.x, w.y, e.pointerType === "touch");
          if (sign) toggleDistrictZoom(sign.id);
        }
      }
      updateCursor();
    }
  };

  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("lostpointercapture", endDrag);
  canvas.addEventListener("pointerleave", () => {
    hoveredLotId = null;
    hoveredDistrictSignId = null;
    updateCursor();
  });

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
  }, { passive: false });

  canvas.addEventListener("dblclick", (e) => {
    e.preventDefault();
  });

  if (!rafId) rafId = requestAnimationFrame(drawFrame);
}
