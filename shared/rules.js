import {
  INCOME_TABLE,
  LOT_DIRECTIONAL_NEIGHBORS,
  LOT_NEIGHBORS,
  SHOP_BY_ID,
  TRADE_CASH_LIMIT,
} from "./constants.js";

export function getNeighborIds(lotId) {
  return LOT_NEIGHBORS.get(Number(lotId)) || [];
}

export function getDirectionalNeighbors(lotId) {
  return LOT_DIRECTIONAL_NEIGHBORS.get(Number(lotId)) || {
    top: null,
    right: null,
    bottom: null,
    left: null,
  };
}

export function getShopComponentIds(placedShops, lotId) {
  const startId = Number(lotId);
  const placedShop = placedShops?.[startId];
  if (!placedShop) return [];

  const visited = new Set();
  const queue = [startId];

  while (queue.length) {
    const nextId = queue.shift();
    if (visited.has(nextId)) continue;

    const nextShop = placedShops?.[nextId];
    if (!nextShop) continue;
    if (nextShop.id !== placedShop.id || nextShop.ownerId !== placedShop.ownerId) continue;

    visited.add(nextId);
    for (const neighborId of getNeighborIds(nextId)) {
      if (!visited.has(neighborId)) queue.push(neighborId);
    }
  }

  return [...visited].sort((a, b) => a - b);
}

export function getShopNeighborLinks(placedShops, lotId) {
  const placed = placedShops?.[Number(lotId)];
  if (!placed) {
    return { top: false, right: false, bottom: false, left: false };
  }
  const dirs = getDirectionalNeighbors(lotId);
  const same = (neighborId) => {
    if (!neighborId) return false;
    const other = placedShops?.[neighborId];
    return Boolean(other && other.id === placed.id && other.ownerId === placed.ownerId);
  };
  return {
    top: same(dirs.top),
    right: same(dirs.right),
    bottom: same(dirs.bottom),
    left: same(dirs.left),
  };
}

export function splitBusinessSizes(count, maxSize) {
  const sizes = [];
  let remaining = count;

  while (remaining >= maxSize) {
    sizes.push(maxSize);
    remaining -= maxSize;
  }

  if (remaining > 0) sizes.push(remaining);
  return sizes;
}

export function getIncomeForBusinessSize(count, maxSize) {
  return count >= maxSize
    ? INCOME_TABLE.complete[maxSize] || 0
    : INCOME_TABLE.incomplete[count] || 0;
}

function splitConnectedLotGroups(lotIds) {
  const remaining = new Set(lotIds.map(Number));
  const groups = [];
  while (remaining.size) {
    const [start] = remaining;
    const group = [];
    const queue = [start];
    remaining.delete(start);
    while (queue.length) {
      const cur = queue.shift();
      group.push(cur);
      for (const nid of getNeighborIds(cur)) {
        if (remaining.has(nid)) {
          remaining.delete(nid);
          queue.push(nid);
        }
      }
    }
    group.sort((a, b) => a - b);
    groups.push(group);
  }
  groups.sort((a, b) => a[0] - b[0]);
  return groups;
}

function enumerateConnectedSubsets(comp, targetSize) {
  const results = [];
  const indexById = new Map(comp.map((id, idx) => [id, idx]));
  const adj = comp.map((id) =>
    getNeighborIds(id)
      .map((nid) => indexById.get(nid))
      .filter((idx) => idx !== undefined),
  );

  function expand(chosen, chosenMask, extension, rootIdx) {
    if (chosen.length === targetSize) {
      results.push(chosen.map((idx) => comp[idx]).sort((a, b) => a - b));
      return;
    }
    const nextExt = [...extension];
    while (nextExt.length) {
      const w = nextExt.shift();
      const newMask = chosenMask | (1 << w);
      const expanded = [...nextExt];
      for (const nb of adj[w]) {
        if (nb <= rootIdx) continue;
        if (newMask & (1 << nb)) continue;
        let seenEarlier = false;
        for (const c of chosen) {
          if (adj[c].includes(nb)) {
            seenEarlier = true;
            break;
          }
        }
        if (!seenEarlier && !expanded.includes(nb)) expanded.push(nb);
      }
      expand([...chosen, w], newMask, expanded, rootIdx);
    }
  }

  for (let i = 0; i < comp.length; i += 1) {
    const initialExt = adj[i].filter((nb) => nb > i);
    expand([i], 1 << i, initialExt, i);
  }
  return results;
}

function partitionPool(ids, maxSize, memo) {
  if (!ids.length) return [];
  const groups = splitConnectedLotGroups(ids);
  if (groups.length > 1) {
    return groups.flatMap((group) => partitionPool(group, maxSize, memo));
  }
  const comp = groups[0];
  if (comp.length <= maxSize) return [comp];

  const key = comp.join(",");
  if (memo.has(key)) return memo.get(key);

  let best = null;
  let bestIncome = -1;
  let bestCount = Infinity;

  if (comp.length <= 12) {
    const subsets = enumerateConnectedSubsets(comp, maxSize);
    for (const chunk of subsets) {
      const chunkSet = new Set(chunk);
      const restIds = comp.filter((id) => !chunkSet.has(id));
      const candidate = [chunk, ...partitionPool(restIds, maxSize, memo)];
      const income = candidate.reduce((sum, part) => sum + getIncomeForBusinessSize(part.length, maxSize), 0);
      if (
        income > bestIncome
        || (income === bestIncome && candidate.length < bestCount)
      ) {
        best = candidate;
        bestIncome = income;
        bestCount = candidate.length;
      }
    }
  }

  if (!best) {
    // Fallback for oversized synthetic graphs (>12 connected tiles): greedy connected BFS from lowest-degree node.
    const compSet = new Set(comp);
    const start = comp.slice().sort(
      (a, b) => getNeighborIds(a).filter((n) => compSet.has(n)).length
        - getNeighborIds(b).filter((n) => compSet.has(n)).length || a - b,
    )[0];
    const chunk = [];
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length && chunk.length < maxSize) {
      const cur = queue.shift();
      chunk.push(cur);
      for (const nid of getNeighborIds(cur)) {
        if (compSet.has(nid) && !seen.has(nid)) {
          seen.add(nid);
          queue.push(nid);
        }
      }
    }
    chunk.sort((a, b) => a - b);
    const chunkSet = new Set(chunk);
    const restIds = comp.filter((id) => !chunkSet.has(id));
    best = [chunk, ...partitionPool(restIds, maxSize, memo)];
  }

  memo.set(key, best);
  return best;
}

/**
 * Partition an orthogonally connected component of same-owner same-type shops into
 * separate contiguous businesses, each capped at `maxSize` (classic Chinatown rule:
 * placing more adjacent tiles than a business's max size creates separate businesses).
 */
export function partitionShopComponent(componentIds = [], maxSize = 3) {
  const cap = Math.max(1, Number(maxSize) || 3);
  const sorted = [...new Set(componentIds.map(Number))].sort((a, b) => a - b);
  if (!sorted.length) return [];
  if (sorted.length <= cap) return [sorted];

  const chunks = partitionPool(sorted, cap, new Map());
  return chunks
    .map((chunk) => [...chunk].sort((a, b) => a - b))
    .sort((a, b) => b.length - a.length || a[0] - b[0]);
}

export function calculateIncomeRows(placedShops = {}) {
  const visited = new Set();
  const rows = [];

  Object.keys(placedShops)
    .map(Number)
    .sort((a, b) => a - b)
    .forEach((lotId) => {
      if (visited.has(lotId)) return;

      const shop = placedShops[lotId];
      if (!shop) return;
      const componentIds = getShopComponentIds(placedShops, lotId);
      componentIds.forEach((id) => visited.add(id));

      const maxSize = shop.size || SHOP_BY_ID[shop.id]?.size || 3;
      const chunks = partitionShopComponent(componentIds, maxSize);
      chunks.forEach((lotIds, businessIndex) => {
        const businessSize = lotIds.length;
        rows.push({
          playerId: shop.ownerId,
          playerName: shop.ownerName,
          shopId: shop.id,
          shopName: shop.name,
          size: businessSize,
          maxSize,
          complete: businessSize >= maxSize,
          income: getIncomeForBusinessSize(businessSize, maxSize),
          lotIds,
          partIndex: businessIndex + 1,
          partCount: chunks.length,
        });
      });
    });

  return rows;
}

export function formatMoney(value) {
  return `${Number(value || 0)}万`;
}

export function normalizeTradeLots(lots) {
  return [...new Set((Array.isArray(lots) ? lots : [])
    .map(Number)
    .filter((id) => Number.isInteger(id) && id >= 1 && id <= 85))]
    .sort((a, b) => a - b);
}

export function normalizeTradeShops(shops) {
  const counts = {};
  Object.entries(shops || {}).forEach(([shopId, count]) => {
    const nextCount = Math.max(0, Math.min(12, Math.floor(Number(count) || 0)));
    if (SHOP_BY_ID[shopId] && nextCount > 0) {
      counts[shopId] = nextCount;
    }
  });
  return counts;
}

export function normalizeTradeCash(value) {
  return Math.max(0, Math.min(TRADE_CASH_LIMIT, Math.floor(Number(value) || 0)));
}

export function normalizeTradePayload(payload) {
  return {
    offer: {
      lots: normalizeTradeLots(payload?.offer?.lots),
      shops: normalizeTradeShops(payload?.offer?.shops),
      cash: normalizeTradeCash(payload?.offer?.cash),
    },
    request: {
      lots: normalizeTradeLots(payload?.request?.lots),
      shops: normalizeTradeShops(payload?.request?.shops),
      cash: normalizeTradeCash(payload?.request?.cash),
    },
  };
}

export function tradeHasContent(trade) {
  return Boolean(
    trade.offer.lots.length
    || Object.keys(trade.offer.shops).length
    || trade.offer.cash
    || trade.request.lots.length
    || Object.keys(trade.request.shops).length
    || trade.request.cash,
  );
}

export function countShopCards(hand = []) {
  return hand.reduce((counts, shop) => {
    counts[shop.id] = (counts[shop.id] || 0) + 1;
    return counts;
  }, {});
}

export function hasShopCards(hand, requestedCounts) {
  const counts = countShopCards(hand);
  return Object.entries(requestedCounts || {}).every(
    ([shopId, count]) => (counts[shopId] || 0) >= count,
  );
}

export function shopCountsToText(shops = {}) {
  return Object.entries(shops)
    .map(([shopId, count]) => `${SHOP_BY_ID[shopId]?.name || shopId}×${count}`)
    .join("、");
}

export function tradeSideText(side = {}) {
  const bits = [];
  if (side.lots?.length) bits.push(`地块 ${side.lots.join("、")}`);
  const shops = shopCountsToText(side.shops);
  if (shops) bits.push(`店铺 ${shops}`);
  if (side.cash) bits.push(`现金 ${side.cash}万`);
  return bits.join(" · ") || "无";
}
