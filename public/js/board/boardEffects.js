import { playSfx } from "../audio.js";
import { LOT_NEIGHBORS, SHOP_BY_ID } from "/shared/constants.js";
import { getShopComponentIds, partitionShopComponent } from "/shared/rules.js";
import { WORLD_W, WORLD_H, TILE_W, PAD_TOP, ROW_SHOP_WIDTH, centers, lotMeta } from "./boardGeometry.js";

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const motionPreference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
let reducedMotion = motionPreference?.matches ?? false;
motionPreference?.addEventListener?.("change", (event) => {
  reducedMotion = event.matches;
});

const waveAnims = new Map();
const payoutLots = new Map();
const shakeAnims = new Map();
const celebrationAnims = new Map();
const celebrationColors = ["#FFF0AD", "#E9B345", "#F4CC6E", "#CE8936", "#FFDFA0"];
const celebrationDuration = 520;
let confetti = [];
let ripples = [];
let sparkles = [];
let ambientParticles = [];
let floaters = [];
let coins = [];
const earningCards = new Set();
let lastAmbientSpawn = 0;

function rrOn(c, x, y, w, h, r) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
}

function paintRoundRect(c, x, y, w, h, r, color) {
  c.fillStyle = color;
  rrOn(c, x, y, w, h, r);
  c.fill();
}

function ellipse(c, x, y, rx, ry, color, rotation = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
  c.fill();
}

function spawnSparkles(wx, wy, count = 12, color = "#FFD45A") {
  const now = performance.now();
  for (let i = 0; i < count; i += 1) {
    const a = (Math.PI * 2 * i) / count + Math.random() * 0.45;
    const spd = 50 + Math.random() * 86;
    sparkles.push({
      x: wx,
      y: wy,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd - 36,
      color,
      start: now,
      life: 520 + Math.random() * 240,
    });
  }
}

function triggerChainWave(placedShops, startLotId, now) {
  const shop = placedShops?.[startLotId];
  const comp = getShopComponentIds(placedShops, startLotId);
  const maxSize = shop?.size || SHOP_BY_ID[shop?.id]?.size || 3;
  const chunk = partitionShopComponent(comp, maxSize).find((part) => part.includes(Number(startLotId))) || comp;
  if (chunk.length < 2) return;
  const compSet = new Set(chunk);
  const visited = new Set([startLotId]);
  const queue = [[startLotId, 0]];
  while (queue.length) {
    const [cur, depth] = queue.shift();
    if (depth > 0) {
      waveAnims.set(cur, { start: now + depth * 60 });
    }
    for (const nid of LOT_NEIGHBORS.get(cur) || []) {
      if (compSet.has(nid) && !visited.has(nid)) {
        visited.add(nid);
        queue.push([nid, depth + 1]);
      }
    }
  }
}

export function triggerInvalidShake(lotId, message = "") {
  const now = performance.now();
  shakeAnims.set(Number(lotId), { start: now });
  playSfx("error");
  const c = centers[Number(lotId)];
  if (c && message) {
    floaters.push({ x: c.x, y: lotMeta[Number(lotId)].y - 4, text: message, bg: "#B83B2E", color: "#FFF", start: now });
  }
}

export function playIncomePayoutFx(incomeRows, { phase, players, viewportEl, viewW, worldToScreen }) {
  if (phase !== "income" || !incomeRows.length) return;
  const now = performance.now();
  const viewportRect = viewportEl?.getBoundingClientRect();
  const cards = new Map([...document.querySelectorAll(".player-card[data-player-id]")]
    .map((card) => [card.dataset.playerId, card]));
  const targets = new Map(players.map((player, index) => {
    const card = cards.get(String(player.id));
    const rect = card?.getBoundingClientRect();
    return [player.id, rect && viewportRect
      ? { x: rect.left + rect.width / 2 - viewportRect.left, y: Math.max(6, rect.bottom - viewportRect.top + 4) }
      : { x: viewW * (index + .5) / Math.max(players.length, 1), y: 8 }];
  }));
  incomeRows.forEach((row, index) => {
    if (!(row.income > 0)) return;
    const ids = (row.lots ?? row.lotIds ?? []).filter((id) => centers[id]);
    if (!ids.length) return;
    const c = {
      x: ids.reduce((sum, id) => sum + centers[id].x, 0) / ids.length,
      y: ids.reduce((sum, id) => sum + centers[id].y, 0) / ids.length,
    };
    const start = now + (reducedMotion ? 0 : Math.min(index * 30, 180));
    ids.forEach((id) => payoutLots.set(Number(id), start));
    // Legacy rows from the game engine already express income in 万.
    const income = row.lots ? row.income / 10000 : row.income;
    floaters.push({
      x: c.x,
      y: c.y - 32,
      text: `+¥${income}万`,
      payout: true,
      bg: "#F6C23E",
      color: "#522E00",
      start,
    });
    if (reducedMotion) return;
    const sp = worldToScreen(c.x, c.y);
    const targetPt = targets.get(row.playerId) || { x: viewW / 2, y: 8 };
    const count = Math.min(8, Math.max(4, ids.length + 3));
    for (let k = 0; k < count; k += 1) {
      coins.push({ sx: sp.x, sy: sp.y, tx: targetPt.x, ty: targetPt.y,
        start: start + k * 17, bend: (k - (count - 1) / 2) * 13, playerId: row.playerId, arrival: k === count - 1 });
    }
  });
}

function pulseEarningCard(playerId) {
  if (earningCards.has(playerId)) return;
  const card = [...document.querySelectorAll(".player-card[data-player-id]")]
    .find((item) => item.dataset.playerId === String(playerId));
  if (!card) return;
  earningCards.add(playerId);
  card.classList.add("is-earning");
  setTimeout(() => {
    card.classList.remove("is-earning");
    earningCards.delete(playerId);
  }, 380);
}

function drawFourPointStar(ctx, x, y, radius) {
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const angle = i * Math.PI / 4 - Math.PI / 2;
    const r = i % 2 ? radius * .33 : radius;
    const px = x + Math.cos(angle) * r;
    const py = y + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = "#FFDD70";
  ctx.strokeStyle = "#9D641B";
  ctx.lineWidth = 1.5;
  ctx.fill();
  ctx.stroke();
}

export function startChainCelebration(chain, origin, now) {
  if (reducedMotion) return;
  celebrationAnims.set(chain.heroId, { ids: chain.ids, start: now });
  for (let i = 0; i < 32; i += 1) {
    const angle = (i / 32) * Math.PI * 2 + Math.random() * .2;
    const speed = 65 + Math.random() * 125;
    confetti.push({
      ...origin, start: now, life: 580 + Math.random() * 350,
      vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 78,
      spin: (Math.random() - .5) * 13, angle, star: i % 5 === 0,
      size: 3 + Math.random() * 3, color: celebrationColors[i % celebrationColors.length],
    });
  }
}

export function chainCelebrationScale(chain, now) {
  if (reducedMotion || !chain) return 1;
  const animation = celebrationAnims.get(chain.heroId);
  if (!animation || animation.ids.length !== chain.ids.length ||
      !animation.ids.every((id, index) => id === chain.ids[index])) return 1;
  const elapsed = Math.max(0, now - animation.start);
  const progress = elapsed / celebrationDuration;
  if (progress >= 1) return 1;
  const smooth = (t) => t * t * (3 - 2 * t);
  return progress < .46
    ? .65 + .47 * smooth(progress / .46)
    : 1.12 - .12 * smooth((progress - .46) / .54);
}

export function clearChainCelebrations() {
  celebrationAnims.clear();
  confetti = [];
}

function drawCelebrationConfetti(ctx, now) {
  if (reducedMotion) {
    clearChainCelebrations();
    return;
  }
  for (const [id, animation] of celebrationAnims) {
    if (now - animation.start >= celebrationDuration) celebrationAnims.delete(id);
  }
  confetti = confetti.filter((piece) => now - piece.start < piece.life);
  for (const piece of confetti) {
    const age = Math.max(0, now - piece.start) / 1000;
    const progress = age * 1000 / piece.life;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (1 - progress) * 2.7);
    ctx.translate(piece.x + age * piece.vx, piece.y + age * piece.vy + 220 * age * age);
    ctx.rotate(piece.angle + age * piece.spin);
    if (piece.star) {
      drawFourPointStar(ctx, 0, 0, piece.size * 1.65);
    } else {
      ctx.scale(.38 + .62 * Math.abs(Math.cos(piece.angle + age * 15)), 1);
      paintRoundRect(ctx, -piece.size / 2, -piece.size, piece.size, piece.size * 2, 1, piece.color);
    }
    ctx.restore();
  }
}

const yearLightStops = [
  [[0, "rgba(255,234,171,.075)"], [.65, "rgba(255,234,171,0)"]],
  [[0, "rgba(244,163,64,.06)"], [1, "rgba(244,163,64,.018)"]],
  [[0, "rgba(255,170,103,.11)"], [.55, "rgba(234,131,80,.025)"], [1, "rgba(178,91,58,.045)"]],
  [[0, "rgba(99,130,183,.105)"], [.52, "rgba(146,163,206,.055)"], [1, "rgba(255,198,114,.07)"]],
];
const yearLightMix = [1, 0, 0, 0];
let previousLightFrame;
let lanternBreath = 1;

function updateYearLight(now, round) {
  const target = round <= 2 ? 0 : round <= 4 ? 1 : round === 5 ? 2 : 3;
  const step = reducedMotion || previousLightFrame === undefined
    ? 1 : 1 - Math.exp(-(now - previousLightFrame) / 200);
  previousLightFrame = now;
  yearLightMix.forEach((weight, index) => {
    yearLightMix[index] = weight + ((index === target ? 1 : 0) - weight) * step;
  });
  lanternBreath = reducedMotion ? 1 : 1 + .15 * Math.sin(now * .0022);
}

function drawYearLight(ctx) {
  ctx.save();
  yearLightStops.forEach((stops, index) => {
    if (yearLightMix[index] < .002) return;
    const light = ctx.createLinearGradient(0, 0, index === 0 ? WORLD_W * .65 : 0, WORLD_H);
    stops.forEach(([offset, color]) => light.addColorStop(offset, color));
    ctx.globalAlpha = yearLightMix[index];
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  });
  ctx.restore();
}

function drawLantern(c, x, y, size = 1) {
  if (yearLightMix[3] > .002 && stoneLanternGlow) {
    const radius = (17 + 13 * yearLightMix[3]) * size;
    c.save();
    c.globalAlpha *= .58 * yearLightMix[3] * lanternBreath;
    c.drawImage(stoneLanternGlow, x - radius, y - radius, radius * 2, radius * 2);
    c.restore();
  }
  ellipse(c, x, y, 5.5 * size, 6 * size, "#A4382A");
  ellipse(c, x - size, y - size, 4.5 * size, 5.3 * size, "#E95D40");
  ellipse(c, x - size * 2, y - size * 2, 1.4 * size, 2 * size, "#FFBE79");
  c.fillStyle = "#EABD60";
  c.fillRect(x - size, y + size * 5, size * 2, size * 3);
}

function drawChainFestoonGarlands(ctx, loadImage, chains, now, opacityForChain) {
  const sway = reducedMotion ? 0 : Math.sin(now * .0042) * 1.6;
  ctx.save();
  ctx.lineCap = "round";
  for (const chain of chains) {
    if (chain.ids.length < 2) continue;
    const sprite = loadImage(SHOP_BY_ID[chain.shopId]?.image);
    if (!sprite?.naturalWidth) continue;
    ctx.globalAlpha = opacityForChain(chain);
    const eaveOffset = (chain.ids.length >= 4 ? TILE_W * .96 : ROW_SHOP_WIDTH) *
      (sprite.naturalHeight / sprite.naturalWidth) * .46;
    for (const id of chain.ids) {
      const a = lotMeta[id];
      for (const next of LOT_NEIGHBORS.get(id) || []) {
        if (next <= id || !chain.idSet.has(next) ||
            (chain.hasLandmark && chain.coreIds.has(id) && chain.coreIds.has(next))) continue;
        const b = lotMeta[next];
        const ax = centers[id].x;
        const bx = centers[next].x;
        const ay = a.sortY - 7 - eaveOffset;
        const by = b.sortY - 7 - eaveOffset;
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2 + 13 + sway;
        ctx.strokeStyle = "#A85D39";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo(mx, my, bx, by);
        ctx.stroke();
        for (const t of [.25, .5, .75]) {
          const y = (1 - t) ** 2 * ay + 2 * (1 - t) * t * my + t ** 2 * by;
          drawLantern(ctx, ax + (bx - ax) * t, y + 3, .74);
        }
      }
    }
  }
  ctx.restore();
}

function drawPaifangLanterns(ctx, now) {
  ctx.save();
  ctx.strokeStyle = "#D6A64B";
  ctx.lineWidth = 1.2;
  for (const side of [-1, 1]) {
    const x = WORLD_W / 2 + side * 26;
    const y = PAD_TOP - 51;
    const sway = reducedMotion ? 0 : Math.sin(now * .0021 + side * .6) * 1.05;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + sway, y + 11);
    ctx.stroke();
    drawLantern(ctx, x + sway, y + 16, .78);
  }
  ctx.restore();
}

const POND_CENTER_X = 636;
const POND_CENTER_Y = 934;
const KOI_COLORS = ["#DB8158", "#FAE7BC", "#DFA450"];
const STONE_LANTERNS = [[934, 240], [37, 735], [108, 1210], [923, 1408]];
const BUTTERFLY_GARDENS = [[636, 934], [430, 720], [438, 447], [818, 427], [899, 1290]];
const TAU = Math.PI * 2;
let stoneLanternGlow;

function drawPondKoiAndRipples(ctx, now) {
  const time = now / 1000;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(POND_CENTER_X, POND_CENTER_Y, 46, 34, 0, 0, TAU);
  ctx.clip();

  for (let i = 0; i < 6; i += 1) {
    const angle = i * 2.4;
    ctx.globalAlpha = .32 * Math.pow(Math.max(0, Math.sin(time * 1.1 + i * 1.7)), 3);
    ellipse(ctx, POND_CENTER_X + 36 * Math.cos(angle) + 2 * Math.sin(time + i),
      POND_CENTER_Y + 23 * Math.sin(angle), 2.6, .65, "#FFFFFA", -.15);
  }

  ctx.strokeStyle = "rgba(255,255,250,0.28)";
  ctx.lineWidth = .8;
  for (let i = 0; i < 2; i += 1) {
    const progress = ((time + i * 4.3) % 9) / 3.5;
    if (progress >= 1) continue;
    const radius = 3 + 15 * progress;
    ctx.globalAlpha = Math.sin(progress * Math.PI);
    ctx.beginPath();
    ctx.ellipse(POND_CENTER_X + i * 26 - 12, POND_CENTER_Y + i * 17 - 9,
      radius, radius * .68, 0, 0, TAU);
    ctx.stroke();
  }

  ctx.globalAlpha = .83;
  for (let i = 0; i < KOI_COLORS.length; i += 1) {
    const angle = time * (.23 + i * .017) + i * 2.1;
    const width = 31 - i * 4;
    const height = 23 - i * 3;
    ctx.save();
    ctx.translate(POND_CENTER_X + width * Math.cos(angle), POND_CENTER_Y + height * Math.sin(angle));
    ctx.rotate(Math.atan2(height * Math.cos(angle), -width * Math.sin(angle)));
    ellipse(ctx, -3.4, Math.sin(time * 5 + i) * .75, 2.1, 1.1, KOI_COLORS[i], -.27);
    ellipse(ctx, .7, 0, 3.8, 1.65, KOI_COLORS[i]);
    ellipse(ctx, 1.7, -.45, 1.15, .55, "#FFF6DD");
    ctx.restore();
  }
  ctx.restore();
}

function drawButterflies(ctx, now) {
  const time = now / 1000;
  for (let i = 0; i < 2; i += 1) {
    const elapsed = time + i * 8;
    const garden = Math.floor(elapsed / 24) * 2 + i;
    const [x, y] = BUTTERFLY_GARDENS[garden % BUTTERFLY_GARDENS.length];
    const age = elapsed % 24;
    const phase = elapsed * .51;
    const wing = 1.5 + 1.3 * Math.sin(elapsed * 17);
    ctx.save();
    ctx.globalAlpha = .63 * Math.min(1, age / 2, (24 - age) / 2);
    ctx.translate(x + 17 * Math.sin(phase), y + 12 * Math.sin(phase * 2 + i));
    ctx.rotate(.5 * Math.cos(phase));
    const color = i ? "#FFF1B5" : "#FFFCED";
    ellipse(ctx, -wing * .65, -.8, wing, 2.6, color, -.42);
    ellipse(ctx, wing * .65, -.8, wing, 2.6, color, .42);
    ellipse(ctx, 0, 0, .6, 1.5, "#BAA874");
    ctx.restore();
  }
}

function drawBirdSilhouette(ctx, x, y, lift, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(.98);
  ctx.beginPath();
  ctx.moveTo(-3.5, 0);
  ctx.quadraticCurveTo(-2, -3.6, -4, -7.2 * lift);
  ctx.quadraticCurveTo(1.8, -5.6 * lift, 1.9, -1);
  ctx.quadraticCurveTo(5.1, -.75, 4.7, .3);
  ctx.quadraticCurveTo(1.3, 1.5, -3, 6.2 * lift);
  ctx.quadraticCurveTo(-2, 2.5, -3.5, 0);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawBirds(ctx, now, shadows) {
  const time = now / 1000;
  // Stagger two flights across an 18-second loop, 8 and 10 seconds apart.
  const cycle = time % 18;
  const secondFlight = cycle >= 8;
  const age = cycle - (secondFlight ? 8 : 0);
  const count = secondFlight ? 2 : 1;
  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const progress = (age - i * .37) / 6.6;
    if (progress <= 0 || progress >= 1) continue;
    const x = -20 + (WORLD_W + 40) * progress + i * 9;
    const y = 35 + (WORLD_H - 95) * progress + 23 * Math.sin(Math.PI * progress) - i * 12;
    const lift = .82 + .18 * Math.sin(time * 8 + i);
    ctx.globalAlpha = Math.min(1, progress * 8, (1 - progress) * 8);
    drawBirdSilhouette(ctx, x + (shadows ? 26 : 0), y + (shadows ? 36 : 0), lift,
      shadows ? "rgba(40,62,28,.12)" : "rgba(255,254,240,.52)");
  }
  ctx.restore();
}

function drawStoneLanternGlows(ctx, now) {
  // Reuse the same soft halo at every lamp and adjust opacity on the main canvas.
  if (!stoneLanternGlow) {
    stoneLanternGlow = document.createElement("canvas");
    stoneLanternGlow.width = stoneLanternGlow.height = 48;
    const glowContext = stoneLanternGlow.getContext("2d");
    const glow = glowContext.createRadialGradient(24, 24, 0, 24, 24, 24);
    glow.addColorStop(0, "#FFE2A2");
    glow.addColorStop(.32, "rgba(255,196,103,.56)");
    glow.addColorStop(1, "rgba(255,180,82,0)");
    glowContext.fillStyle = glow;
    glowContext.fillRect(0, 0, 48, 48);
  }

  ctx.save();
  for (let i = 0; i < STONE_LANTERNS.length; i += 1) {
    const [x, y] = STONE_LANTERNS[i];
    ctx.globalAlpha = reducedMotion ? .24 : .24 + .08 * Math.sin(now * .00105 + i * 1.4);
    ctx.globalAlpha += .26 * yearLightMix[3] * lanternBreath;
    const radius = 24 + 15 * yearLightMix[3];
    ctx.drawImage(stoneLanternGlow, x - radius, y - radius, radius * 2, radius * 2);
  }
  ctx.restore();
}

function drawMeadowBreeze(ctx, now) {
  const time = now / 1000;
  ctx.save();
  for (let i = 0; i < 4; i += 1) {
    const elapsed = time + i * 5.3;
    const age = elapsed % 21;
    const cycle = Math.floor(elapsed / 21);
    const x = ((cycle * 173 + i * 239) % (WORLD_W - 120)) + age * 5;
    const y = 28 + (cycle * 317 + i * 367) % (WORLD_H - 110) + age * 2.4;
    const flutter = Math.sin(age * 1.4 + i);
    ctx.globalAlpha = .38 * Math.min(1, age / 3, (21 - age) / 3);
    ellipse(ctx, x + 4 * flutter, y, i % 2 ? 3 : 2.6, 1.05 + .35 * flutter,
      i % 2 ? "#D5EBA1" : "#FFD3DC", -.4 + .45 * flutter);
  }
  ctx.restore();
}

function spawnChainAmbientParticles(activeChains, now) {
  if (now - lastAmbientSpawn < 360) return;
  lastAmbientSpawn = now;
  for (const c of activeChains) {
    if (c.ids.length < 2) continue;
    if (ambientParticles.length >= 40) break;
    const hm = lotMeta[c.heroId];
    if (!hm) continue;
    const cx = hm.x + hm.w / 2 + (Math.random() - 0.5) * 32;
    const cy = hm.y + 18;
    const sid = c.shopId;
    if (sid === "tea" || sid === "dimsum" || sid === "restaurant") {
      ambientParticles.push({ kind: "steam", x: cx, y: cy, vx: (Math.random() - 0.5) * 8, vy: -18 - Math.random() * 10, start: now, life: 1500 });
    } else if (sid === "florist") {
      ambientParticles.push({ kind: "petal", x: cx, y: cy, vx: 12 + Math.random() * 10, vy: -10 + Math.random() * 6, start: now, life: 1600 });
    } else if (sid === "laundry" || sid === "seafood") {
      ambientParticles.push({ kind: "bubble", x: cx, y: cy, vx: (Math.random() - 0.5) * 14, vy: -22 - Math.random() * 8, start: now, life: 1400 });
    } else if (["jewelry", "photo", "factory", "clothing", "pawn", "antique"].includes(sid)) {
      ambientParticles.push({ kind: "glint", x: cx, y: cy + Math.random() * 18, vx: 0, vy: -12, start: now, life: 950 });
    }
  }
}


export function drawPlacementRipples(ctx, now) {
  ripples = ripples.filter((r) => now - r.start < 620);
  for (const r of ripples) {
    const u = (now - r.start) / 620;
    const ease = 1 - Math.pow(1 - u, 3);
    ctx.save();
    ctx.strokeStyle = r.color;
    ctx.globalAlpha = (1 - u) * 0.85;
    ctx.lineWidth = (r.wide ? 6 : 4.5) * (1 - u * 0.5);
    ctx.beginPath();
    ctx.arc(r.x, r.y, 16 + ease * r.maxR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

export function drawPayoutHighlights(ctx, now, phase) {
  if (phase !== "income") payoutLots.clear();
  for (const [id, start] of payoutLots) {
    const progress = (now - start) / 530;
    if (progress >= 1) {
      payoutLots.delete(id);
      continue;
    }
    if (progress < 0) continue;
    const lot = lotMeta[id];
    ctx.save();
    ctx.globalAlpha = reducedMotion ? .55 * (1 - progress) : .85 * Math.sin(Math.PI * progress);
    rrOn(ctx, lot.x + 2, lot.y + 2, lot.w - 4, lot.h - 4, 8);
    ctx.strokeStyle = "rgba(255,201,75,.22)";
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.strokeStyle = "#FFE298";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }
}

export function drawShopParticles(ctx, now, activeChains) {
  spawnChainAmbientParticles(activeChains, now);
  ambientParticles = ambientParticles.filter((p) => now - p.start < p.life);
  for (const p of ambientParticles) {
    const u = (now - p.start) / p.life;
    const x = p.x + p.vx * u + Math.sin(u * Math.PI * 2 + p.x) * 4;
    const y = p.y + p.vy * u;
    const alpha = Math.sin(u * Math.PI) * 0.78;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (p.kind === "steam") {
      ctx.fillStyle = "#FFFDF8";
      ctx.beginPath();
      ctx.arc(x, y, 4 + u * 6, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === "petal") {
      ctx.translate(x, y);
      ctx.rotate(u * 4);
      ctx.fillStyle = "#FFB3C9";
      ctx.beginPath();
      ctx.ellipse(0, 0, 4.5, 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === "bubble") {
      ctx.strokeStyle = "#A3E4FF";
      ctx.fillStyle = "rgba(224, 248, 255, 0.45)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(x, y, 3.6 + u * 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      // 4-point star glint
      ctx.translate(x, y);
      ctx.fillStyle = "#FFE57A";
      const r = 5.5 * Math.sin(u * Math.PI);
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.3, -r * 0.3);
      ctx.lineTo(r, 0);
      ctx.lineTo(r * 0.3, r * 0.3);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.3, r * 0.3);
      ctx.lineTo(-r, 0);
      ctx.lineTo(-r * 0.3, -r * 0.3);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

export function drawFeedback(ctx, now, phase) {
  drawCelebrationConfetti(ctx, now);
  sparkles = sparkles.filter((sp) => now - sp.start < sp.life);
  for (const sp of sparkles) {
    if (now < sp.start) continue;
    const u = (now - sp.start) / sp.life;
    ctx.save();
    ctx.globalAlpha = 1 - u;
    ctx.fillStyle = sp.color;
    ctx.beginPath();
    ctx.arc(sp.x + sp.vx * u * 0.65, sp.y + sp.vy * u * 0.65 + 96 * u * u, 4.8 * (1 - u * 0.45), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  floaters = floaters.filter((fl) => now - fl.start < 1200 && (!fl.payout || phase === "income"));
  for (const fl of floaters) {
    if (now < fl.start) continue;
    const u = (now - fl.start) / 1200;
    const ease = 1 - Math.pow(1 - u, 3);
    const alpha = u < 0.72 ? 1 : (1 - u) / 0.28;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = "900 16px -apple-system,'PingFang SC',sans-serif";
    const tw = ctx.measureText(fl.text).width + 20;
    const fx = clamp(fl.x, tw / 2 + 12, WORLD_W - tw / 2 - 12);
    const fy = fl.y - (reducedMotion && fl.payout ? 0 : ease * 56);
    ctx.fillStyle = fl.bg || "#433425";
    ctx.strokeStyle = "#FFF8E0";
    ctx.lineWidth = 2;
    rrOn(ctx, fx - tw / 2, fy - 14, tw, 28, 14);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = fl.color || "#FFF";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(fl.text, fx, fy + 0.5);
    ctx.restore();
  }
}

export function drawPayoutCoins(ctx, now, phase) {
  if (reducedMotion || phase !== "income") coins = [];
  coins = coins.filter((c) => {
    if (now - c.start < 430) return true;
    if (c.arrival) pulseEarningCard(c.playerId);
    return false;
  });
  for (const c of coins) {
    if (now < c.start) continue;
    const u = clamp((now - c.start) / 430, 0, 1);
    const e = u * u * (3 - 2 * u);
    const q = 1 - e;
    const controlX = (c.sx + c.tx) / 2 + c.bend;
    const controlY = Math.max(4, Math.min(c.sy, c.ty) - 65 + Math.abs(c.bend) * .45);
    const x = q * q * c.sx + 2 * q * e * controlX + e * e * c.tx;
    const y = q * q * c.sy + 2 * q * e * controlY + e * e * c.ty;
    ctx.fillStyle = "#FFD24D";
    ctx.strokeStyle = "#B87408";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(x, y, 7 * (1 - u * 0.25), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 4.6 * (1 - u * .25), 0, Math.PI * 2);
    ctx.strokeStyle = "#FFF1AA";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(x - 2, y - 2.5, 1.7, .8, -.5, 0, Math.PI * 2);
    ctx.fillStyle = "#FFF9D2";
    ctx.fill();
  }
}

export function addRipple(ripple) {
  ripples.push(ripple);
}

export function showPlacementLabel(x, y, label, now) {
  floaters = floaters.filter((fl) =>
    now - fl.start < 1200 && (Math.abs(fl.x - x) >= 150 || Math.abs(fl.y - y) >= 36)
  );
  floaters.push({ x, y, ...label, start: now });
}

export { clamp, reducedMotion, rrOn, paintRoundRect, ellipse, spawnSparkles, triggerChainWave, waveAnims, shakeAnims, yearLightMix, updateYearLight, drawFourPointStar, drawYearLight, drawChainFestoonGarlands, drawPaifangLanterns, drawPondKoiAndRipples, drawButterflies, drawBirds, drawStoneLanternGlows, drawMeadowBreeze };
