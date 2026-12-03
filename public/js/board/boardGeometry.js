import { DISTRICTS, LOT_NEIGHBORS, SHOP_BY_ID } from "/shared/constants.js";
import { getIncomeForBusinessSize, getShopComponentIds, partitionShopComponent, splitBusinessSizes } from "/shared/rules.js";

const TILE_W = 88;
const TILE_H = 78;
const GAP_X = 5;
const GAP_Y = 4;
const STREET_X = 88;
const STREET_Y = 74;
const PAD_X = 101;
const PAD_TOP = 110;
const PAD_BOT = 60;
const TILE_LIP = 7.5;
const LEFT_W = 4 * TILE_W + 3 * GAP_X;
const ROW_H = 5 * TILE_H + 4 * GAP_Y;
const WORLD_W = 2 * (LEFT_W + PAD_X) + STREET_X;
const WORLD_H = PAD_TOP + 3 * ROW_H + 2 * STREET_Y + PAD_BOT;
// Fit the six courtyard walls and the paifang inside the playable view.
const FIT_W = 2 * LEFT_W + STREET_X + 34;
const FIT_TOP = 18;
const FIT_BOT = WORLD_H - PAD_BOT + 18;
const FIT_H = FIT_BOT - FIT_TOP;
const FIT_CY = (FIT_TOP + FIT_BOT) / 2;

const COL_X = [PAD_X, PAD_X + LEFT_W + STREET_X];
const ROW_Y = [PAD_TOP, PAD_TOP + ROW_H + STREET_Y, PAD_TOP + (ROW_H + STREET_Y) * 2];
const ROW_SHOP_WIDTH = TILE_W * 1.12;

// District ID -> (column 0..1, row 0..2) in 2x3 portrait Chinatown grid
const DISTRICT_SLOT = {
  1: { col: 0, row: 0 }, // 勿街西区 (4x5)
  2: { col: 1, row: 0 }, // 茶香中街 (3x5)
  3: { col: 0, row: 1 }, // 坚尼东区 (4x5)
  4: { col: 1, row: 1 }, // 包厘南坊 (4x5)
  5: { col: 0, row: 2, alignRight: true }, // 宰也酒巷 (3x5)
  6: { col: 1, row: 2 }, // 百老汇角 (4x4)
};

function chainIncome(count, size) {
  let sum = 0;
  for (const part of splitBusinessSizes(count, size)) {
    sum += getIncomeForBusinessSize(part, size);
  }
  return sum;
}

const lotMeta = {};
const centers = {};
const districtRects = {};
const districtSignRects = {};

for (const d of DISTRICTS) {
  const slot = DISTRICT_SLOT[d.id];
  const ox = COL_X[slot.col] + (slot.alignRight ? (4 - d.cols) * (TILE_W + GAP_X) : 0);
  const oy = ROW_Y[slot.row];
  const cells = [];
  d.grid.forEach((row, r) => {
    row.forEach((id, col) => {
      if (!id) return;
      const x = ox + col * (TILE_W + GAP_X);
      const y = oy + r * (TILE_H + GAP_Y);
      centers[id] = { x: x + TILE_W / 2, y: y + TILE_H / 2 };
      lotMeta[id] = {
        id, districtId: d.id, districtName: d.name, row: r, col, x, y,
        w: TILE_W, h: TILE_H, sortY: y + TILE_H,
      };
      cells.push(lotMeta[id]);
    });
  });
  const minX = Math.min(...cells.map(m => m.x));
  const minY = Math.min(...cells.map(m => m.y));
  const maxX = Math.max(...cells.map(m => m.x + m.w));
  const maxY = Math.max(...cells.map(m => m.y + m.h));
  districtRects[d.id] = { x: minX - 10, y: minY - 10, w: maxX - minX + 20, h: maxY - minY + 20 };
  const topLeftCell = cells.filter(m => m.row === 0).sort((a, b) => a.x - b.x)[0];
  districtSignRects[d.id] = { x: topLeftCell.x + 2, y: topLeftCell.y - 31, w: 94, h: 22 };
}

const orderedLots = Object.values(lotMeta).sort((a, b) => a.sortY - b.sortY || a.x - b.x);

function findLargestSolidRect(ids) {
  const cells = ids.map(id => lotMeta[id]).filter(Boolean);
  if (!cells.length) return null;
  const occupied = new Set(cells.map(m => `${m.row},${m.col}`));
  const centroidR = cells.reduce((sum, m) => sum + m.row, 0) / cells.length;
  const centroidC = cells.reduce((sum, m) => sum + m.col, 0) / cells.length;
  let best = null;
  for (const a of cells) for (const b of cells) {
    if (b.row < a.row || b.col < a.col) continue;
    let solid = true;
    for (let row = a.row; row <= b.row && solid; row += 1) {
      for (let col = a.col; col <= b.col; col += 1) {
        if (!occupied.has(`${row},${col}`)) { solid = false; break; }
      }
    }
    if (!solid) continue;
    const rows = b.row - a.row + 1;
    const cols = b.col - a.col + 1;
    const area = rows * cols;
    const squareness = Math.abs(rows - cols);
    const distance = ((a.row + b.row) / 2 - centroidR) ** 2 +
      ((a.col + b.col) / 2 - centroidC) ** 2;
    if (!best || area > best.area ||
        (area === best.area && (squareness < best.squareness ||
          (squareness === best.squareness && distance < best.distance)))) {
      best = { r0: a.row, r1: b.row, c0: a.col, c1: b.col,
        rows, cols, area, squareness, distance };
    }
  }
  return best;
}

function pickChainHeroLot(ids) {
  if (ids.length <= 1) return ids[0];
  const idSet = new Set(ids);
  const cx = ids.reduce((s, id) => s + centers[id].x, 0) / ids.length;
  const cy = ids.reduce((s, id) => s + centers[id].y, 0) / ids.length;
  let bestId = ids[0];
  let bestScore = -Infinity;
  for (const id of ids) {
    const deg = (LOT_NEIGHBORS.get(id) || []).filter((n) => idSet.has(n)).length;
    const dist = Math.hypot(centers[id].x - cx, centers[id].y - cy);
    const score = deg * 100 - dist * 0.4;
    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }
  return bestId;
}

export function buildActiveChains(placedShops) {
  const activeChains = [];
  const chainByLotId = new Map();
  const visitedLots = new Set();
  for (const id of Object.keys(placedShops).map(Number).sort((a, b) => a - b)) {
    if (visitedLots.has(id)) continue;
    const compIds = getShopComponentIds(placedShops, id).filter(lotId => lotMeta[lotId]);
    if (!compIds.length) continue;
    compIds.forEach(lotId => visitedLots.add(lotId));
    const shop = placedShops[id];
    const maxSize = shop.size || SHOP_BY_ID[shop.id]?.size || 3;
    const chunks = partitionShopComponent(compIds, maxSize);
    for (const ids of chunks) {
      const cells = ids.map(lotId => lotMeta[lotId]);
      const maxY = Math.max(...cells.map(m => m.sortY));
      const idSet = new Set(ids);
      const gridIds = new Map(cells.map(m => [`${m.row},${m.col}`, m.id]));
      const coreRect = findLargestSolidRect(ids);
      const coreIds = new Set(cells.filter(m => m.row >= coreRect.r0 && m.row <= coreRect.r1 &&
        m.col >= coreRect.c0 && m.col <= coreRect.c1).map(m => m.id));
      const hasLandmark = ids.length >= 4 && coreRect.rows >= 2 && coreRect.cols >= 2;
      const coreCells = [...coreIds].map(lotId => lotMeta[lotId]);
      const coreMinX = Math.min(...coreCells.map(m => m.x));
      const coreMaxX = Math.max(...coreCells.map(m => m.x + m.w));
      const coreMinY = Math.min(...coreCells.map(m => m.y));
      const coreMaxY = Math.max(...coreCells.map(m => m.sortY));
      const northGuardIds = hasLandmark ? Object.values(lotMeta)
        .filter(m => m.districtId === cells[0].districtId && m.row === coreRect.r0 - 1 &&
          m.col >= coreRect.c0 && m.col <= coreRect.c1 && !idSet.has(m.id))
        .map(m => m.id) : [];
      const plaqueX = (coreMinX + coreMaxX) / 2;
      // Anchor multi-lot plaques near the bottom foot so big landmark roofs & storefronts stay clearly visible.
      const plaqueY = hasLandmark
        ? coreMaxY - 40
        : coreRect.rows >= 2
          ? coreMaxY - 38
          : coreMaxY - 32;
      const chain = {
        shopId: shop.id, name: shop.name, maxSize, ids, idSet, gridIds, maxY,
        heroId: pickChainHeroLot(ids),
        plaqueX, plaqueY, coreRect, coreIds, coreMinX, coreMaxX, coreMinY, coreMaxY,
        hasLandmark, northGuardIds,
        landmarkX: (coreMinX + coreMaxX) / 2,
        landmarkBaseY: coreMaxY - 6,
        full: ids.length >= maxSize,
        income: getIncomeForBusinessSize(ids.length, maxSize),
      };
      activeChains.push(chain);
      for (const lotId of ids) chainByLotId.set(lotId, chain);
    }
  }
  return { activeChains, chainByLotId };
}

export { TILE_W, TILE_H, GAP_X, GAP_Y, PAD_TOP, TILE_LIP, WORLD_W, WORLD_H, FIT_W, FIT_H, FIT_CY, ROW_SHOP_WIDTH, DISTRICT_SLOT, lotMeta, centers, districtRects, districtSignRects, orderedLots, chainIncome };
