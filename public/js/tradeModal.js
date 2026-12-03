import { LOT_NEIGHBORS, LOTS_BY_ID, PLAYER_PALETTE, SHOP_BY_ID, TRADE_CASH_LIMIT } from "/shared/constants.js";
import { calculateIncomeRows, formatMoney, getShopComponentIds, tradeSideText } from "/shared/rules.js";
import {
  escapeHtml,
  getPlayerById,
  getPlayerLotIds,
  getSelfPlayer,
  groupShopCards,
  makeEmptyTradeDraft,
  state,
} from "./state.js";

const tradeModalEl = document.querySelector("#tradeModal");
const tradeTitleEl = document.querySelector("#tradeTitle");
const tradeCountdownEl = document.querySelector("#tradeCountdown");
const tradeMapPickCountdownEl = document.querySelector("#tradeMapPickCountdown");
const tradeBodyEl = document.querySelector("#tradeBody");
const tradeFooterEl = document.querySelector("#tradeFooter");
const tradeSummaryBarEl = document.querySelector("#tradeSummaryBar");
const submitTradeButton = document.querySelector("#submitTradeButton");
const clearTradeDraftButton = document.querySelector("#clearTradeDraftButton");

const DISTRICT_DOT_COLORS = {
  1: "#E09A4F", // 勿街西区
  2: "#6EB376", // 茶香中街
  3: "#689CE0", // 坚尼东区
  4: "#E5859F", // 包厘南坊
  5: "#EA9D68", // 宰也酒巷
  6: "#E4C056", // 百老汇角
};

const cashSteps = [-5, -1, 1, 5];
let activeCallbacks = {};
let submittingDraft = null;
let resumeComposerAfterIncoming = null;
let composerAssetKey;
let respondingToTrade = null;
let waitingTradeId = null;
let activeTradeTab = "offer"; // "offer" | "request"
let counterClock = null;
let counterTimer = null;

function stopCounterTimer() {
  clearInterval(counterTimer);
  counterTimer = null;
}

function renderCountdownBadge(el, secs, prefix = "") {
  if (!el) return;
  if (secs === null) {
    el.hidden = true;
    el.classList.remove("is-urgent");
    return;
  }
  el.textContent = `${prefix}${secs}s`;
  el.classList.toggle("is-urgent", secs <= 15);
  el.hidden = false;
}

export function updateCounterCountdownUI() {
  const counterId = !state.incomingTrade && !waitingTradeId ? state.tradeDraft.previousTradeId : null;
  const modalOpen = tradeModalEl.getAttribute("aria-hidden") === "false";
  const pickOpen = Boolean(state.tradeMapPick?.active);
  const active = Boolean(counterId && counterClock?.tradeId === counterId && (modalOpen || pickOpen));
  if (!active) {
    renderCountdownBadge(tradeCountdownEl, null);
    renderCountdownBadge(tradeMapPickCountdownEl, null);
    stopCounterTimer();
    return;
  }
  const remainingMs = Math.max(0, counterClock.deadlineMs - Date.now());
  const secs = Math.ceil(remainingMs / 1000);
  renderCountdownBadge(tradeCountdownEl, modalOpen ? secs : null, "还价 ");
  renderCountdownBadge(tradeMapPickCountdownEl, pickOpen ? secs : null, "");
  if (remainingMs <= 0) {
    stopCounterTimer();
  } else if (!counterTimer) {
    counterTimer = setInterval(updateCounterCountdownUI, 250);
  }
}

export function syncTradeCounterClock(game) {
  const id = game?.activeCounterTradeId || null;
  const remainingMs = Number(game?.activeCounterRemainingMs);
  if (id && Number.isFinite(remainingMs) && remainingMs > 0) {
    counterClock = { tradeId: id, deadlineMs: Date.now() + remainingMs };
  } else if (!id) {
    counterClock = null;
  }
  updateCounterCountdownUI();
}

export function initTradeModal(callbacks) {
  activeCallbacks = callbacks;
  document.querySelector("#closeTradeButton")?.addEventListener("click", () => {
    if (state.incomingTrade) peekIncomingTrade();
    else closeTradeModal();
  });
  tradeModalEl.addEventListener("click", (e) => {
    if (e.target === tradeModalEl && !state.incomingTrade) closeTradeModal();
  });
  clearTradeDraftButton.addEventListener("click", () => {
    Object.assign(state.tradeDraft, makeEmptyTradeDraft(state.tradeDraft.targetId));
    renderComposer();
  });
  submitTradeButton.addEventListener("click", () => {
    if (state.incomingTrade) return;
    submitComposerTrade();
  });
}

export function markResumeComposerAfterIncoming() {
  if (state.tradeDraft.previousTradeId || waitingTradeId) return;
  resumeComposerAfterIncoming = {
    draft: state.tradeDraft,
    title: state.tradeComposerTitle,
    tab: activeTradeTab,
  };
}

export function syncIncomingTrades(pending, { incoming, resolvedId } = {}) {
  const phaseClosed = ["income", "final"].includes(state.game?.phase);
  const source = phaseClosed ? [] : Array.isArray(pending) ? pending : state.incomingTradeQueue;
  const isForMe = (trade) => trade?.id && trade.toId === state.playerId;
  const byId = new Map(source.filter(isForMe).map((trade) => [trade.id, trade]));
  if (!phaseClosed && isForMe(incoming)) byId.set(incoming.id, incoming);
  byId.delete(resolvedId);
  const current = state.incomingTrade;
  if (current && byId.has(current.id)) byId.set(current.id, current);
  state.incomingTradeQueue = [...byId.values()];

  if (current && !byId.has(current.id) && (phaseClosed || respondingToTrade !== current)) {
    closeTradeModal();
  }
  const income = tradeBodyEl.querySelector("#incomingTradeIncome");
  if (state.incomingTrade && income) {
    const { request, offer, fromId } = state.incomingTrade;
    income.innerHTML = tradeIncomeHtml(request, offer, fromId);
  }
  if (phaseClosed || state.incomingTrade || !state.incomingTradeQueue.length) return;
  const next = state.incomingTradeQueue[0];
  const answersSubmission = submittingDraft && next.isCounter && next.fromId === submittingDraft.targetId;
  if (tradeModalEl.getAttribute("aria-hidden") === "false" && !answersSubmission) {
    markResumeComposerAfterIncoming();
  }
  openIncomingTradeModal(next);
}

export function refreshTradeComposerIfOpen() {
  if (state.incomingTrade || tradeModalEl.getAttribute("aria-hidden") !== "false"
      || ["income", "final"].includes(state.game?.phase)) return;
  if (waitingTradeId) {
    if (state.game?.outgoingPendingTrade?.id !== waitingTradeId) closeTradeModal();
    return;
  }
  if (state.tradeDraft.previousTradeId && submittingDraft !== state.tradeDraft
      && state.game?.activeCounterTradeId !== state.tradeDraft.previousTradeId) {
    closeTradeModal({ cancelCounter: false });
    activeCallbacks.onCounterExpired?.();
    return;
  }
  updateCounterCountdownUI();
  const target = getPlayerById(state.tradeDraft.targetId);
  const self = getSelfPlayer();
  const nextKey = JSON.stringify([
    getOtherPlayers().map(({ id, name, color, avatarId }) => [id, name, color, avatarId]),
    state.game?.busyTradePlayerIds,
    state.game?.cash ?? self?.cash, target?.cash, getPlayerLotIds(self?.id),
    getPlayerLotIds(target?.id), state.game?.placedShops, state.game?.shopCards, state.game?.publicShopHands?.[target?.id],
  ]);
  if (nextKey === composerAssetKey) return;
  composerAssetKey = nextKey;
  renderComposer();
}

function setIncomingTradePeek(active) {
  state.incomingTradePeek.active = active;
  activeCallbacks.onIncomingTradePeekChange?.();
}

function peekIncomingTrade() {
  suspendTradeComposer();
  setIncomingTradePeek(true);
}

export function closeTradeModal({ cancelCounter = true, resumeComposer = true } = {}) {
  const counterId = !state.incomingTrade && !waitingTradeId && state.tradeDraft.previousTradeId;
  const savedComposer = resumeComposerAfterIncoming;
  resumeComposerAfterIncoming = null;
  waitingTradeId = null;
  state.incomingTrade = null;
  setIncomingTradePeek(false);
  tradeModalEl.setAttribute("aria-hidden", "true");
  const canTrade = state.game && !["income", "final"].includes(state.game.phase);
  if (counterId) {
    state.tradeDraft = makeEmptyTradeDraft();
    if (cancelCounter && canTrade) activeCallbacks.onCancelCounterDraft?.(counterId);
  }
  if (savedComposer && resumeComposer && canTrade) {
    state.tradeDraft = savedComposer.draft;
    state.tradeComposerTitle = savedComposer.title;
    activeTradeTab = savedComposer.tab;
    resumeTradeComposer();
  }
  updateCounterCountdownUI();
}

function getOtherPlayers() {
  return (state.room?.players || []).filter((p) => p.id !== state.playerId);
}

function serializeDraft() {
  const d = state.tradeDraft;
  return {
    offer: {
      lots: [...d.offerLots].sort((a, b) => a - b),
      shops: { ...d.offerShops },
      cash: Number(d.offerCash || 0),
    },
    request: {
      lots: [...d.requestLots].sort((a, b) => a - b),
      shops: { ...d.requestShops },
      cash: Number(d.requestCash || 0),
    },
  };
}

function hasDraftContent(payload) {
  return Boolean(
    payload.offer.lots.length
    || Object.keys(payload.offer.shops).length
    || payload.offer.cash
    || payload.request.lots.length
    || Object.keys(payload.request.shops).length
    || payload.request.cash,
  );
}

function countSideItems(side) {
  const shopCount = Object.values(side.shops || {}).reduce((sum, n) => sum + Number(n || 0), 0);
  return (side.lots?.length || 0) + shopCount + (side.cash > 0 ? 1 : 0);
}

function getEmptyComponent(deeds, placedShops, playerId, startLotId) {
  if (deeds.get(startLotId) !== playerId || placedShops[startLotId]) return [];
  const seen = new Set([startLotId]);
  const queue = [startLotId];
  while (queue.length) {
    const cur = queue.shift();
    for (const next of LOT_NEIGHBORS.get(cur) || []) {
      if (seen.has(next)) continue;
      if (deeds.get(next) === playerId && !placedShops[next]) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...seen].sort((a, b) => a - b);
}

function tradeClusterHintsHtml(offer, request, otherId, originalDeeds, projectedDeeds, originalShops, projectedShops) {
  const otherName = getPlayerById(otherId)?.name || "对方";
  const transfers = [
    ...(offer.lots || []).map((id) => ({ id: Number(id), fromId: state.playerId, toId: otherId })),
    ...(request.lots || []).map((id) => ({ id: Number(id), fromId: otherId, toId: state.playerId })),
  ].filter(({ id, fromId }) => originalDeeds.get(id) === fromId && !originalShops[id]);

  if (!transfers.length) return "";

  const hints = [];
  const seenGainClusters = new Set();
  const seenShopSynergies = new Set();
  const seenLossClusters = new Set();

  for (const { id, toId } of transfers) {
    const toLabel = toId === state.playerId ? "我方" : otherName;
    const isSelfGain = toId === state.playerId;
    const districtName = LOTS_BY_ID.get(id)?.districtName || "";

    for (const nid of LOT_NEIGHBORS.get(id) || []) {
      const adjShop = projectedShops[nid];
      if (!adjShop || adjShop.ownerId !== toId) continue;
      const shopInfo = SHOP_BY_ID[adjShop.id];
      const maxSize = shopInfo?.size || adjShop.size || 3;
      const curSize = getShopComponentIds(projectedShops, nid).length;
      if (curSize >= maxSize) continue;
      const key = `${toId}:${adjShop.id}:${id}`;
      if (seenShopSynergies.has(key)) continue;
      seenShopSynergies.add(key);
      const shopName = shopInfo?.name || adjShop.name || "商铺";
      hints.push({
        tone: isSelfGain ? "gain" : "warn",
        text: `${toLabel}得 #${id} → 紧邻${shopName}(${curSize}/${maxSize})，可扩建`,
      });
      break;
    }

    const comp = getEmptyComponent(projectedDeeds, projectedShops, toId, id);
    if (comp.length >= 2) {
      const compKey = `${toId}:${comp.join(",")}`;
      if (!seenGainClusters.has(compKey)) {
        seenGainClusters.add(compKey);
        const gainedInComp = transfers
          .filter((t) => t.toId === toId && comp.includes(t.id))
          .map((t) => `#${t.id}`)
          .join("、");
        hints.push({
          tone: isSelfGain ? "gain" : "warn",
          text: `${toLabel}得 ${gainedInComp} → ${districtName}形成 ${comp.length} 连空地`,
        });
      }
    }
  }

  for (const { id, fromId } of transfers) {
    const beforeComp = getEmptyComponent(originalDeeds, originalShops, fromId, id);
    if (beforeComp.length < 2) continue;
    const compKey = `${fromId}:${beforeComp.join(",")}`;
    if (seenLossClusters.has(compKey)) continue;
    seenLossClusters.add(compKey);
    const remainingIds = beforeComp.filter((lotId) => projectedDeeds.get(lotId) === fromId && !projectedShops[lotId]);
    let maxAfter = 0;
    for (const remId of remainingIds) {
      const remComp = getEmptyComponent(projectedDeeds, projectedShops, fromId, remId);
      if (remComp.length > maxAfter) maxAfter = remComp.length;
    }
    if (maxAfter < beforeComp.length) {
      const fromLabel = fromId === state.playerId ? "我方" : otherName;
      const districtName = LOTS_BY_ID.get(id)?.districtName || "";
      const lostInComp = transfers
        .filter((t) => t.fromId === fromId && beforeComp.includes(t.id))
        .map((t) => `#${t.id}`)
        .join("、");
      hints.push({
        tone: fromId === state.playerId ? "loss" : "flat",
        text: `${fromLabel}出 ${lostInComp} → ${districtName}空地连片 ${beforeComp.length} → ${maxAfter}`,
      });
    }
  }

  if (!hints.length) {
    hints.push({ tone: "flat", text: "本次空地均为孤地（暂无连片变化）" });
  }

  return `
    <div class="trade-cluster-hints">
      <strong>空地连片提示</strong>
      ${hints.slice(0, 3).map(({ tone, text }) => `<span class="trade-income-${tone}">${escapeHtml(text)}</span>`).join("")}
    </div>
  `;
}

function tradeIncomeHtml(offer, request, otherId) {
  const original = state.game?.placedShops || {};
  const originalDeeds = new Map((state.game?.publicLots || []).map(({ lotId, playerId }) => [Number(lotId), playerId]));
  const deeds = new Map(originalDeeds);
  const projected = { ...original };
  for (const [side, fromId, toId] of [[offer, state.playerId, otherId], [request, otherId, state.playerId]]) {
    for (const lotId of side.lots || []) {
      if (deeds.get(Number(lotId)) !== fromId) continue;
      deeds.set(Number(lotId), toId);
      if (projected[lotId]) projected[lotId] = { ...projected[lotId], ownerId: toId };
    }
  }
  const before = calculateIncomeRows(original);
  const after = calculateIncomeRows(projected);
  const total = (rows, id) => rows.reduce((sum, row) => sum + (row.playerId === id ? row.income : 0), 0);
  const lines = [[state.playerId, "我方"], [otherId, "对方"]].map(([id, label]) => {
    const start = total(before, id);
    const end = total(after, id);
    const delta = end - start;
    const change = delta ? ` (${delta > 0 ? "+" : "−"}${formatMoney(Math.abs(delta))})` : "";
    const tone = delta > 0 ? "gain" : delta < 0 ? "loss" : "flat";
    return `<span class="trade-income-${tone}">${label} ¥${formatMoney(start)} → ¥${formatMoney(end)}${change}</span>`;
  });
  const clusterHints = tradeClusterHintsHtml(offer, request, otherId, originalDeeds, deeds, original, projected);
  return `<div class="trade-income"><strong>成交后预计年收入</strong><div>${lines.join("")}</div>${clusterHints}</div>`;
}

function counterHistoryHtml({ counterRound, history } = {}) {
  const previous = history?.at(-1);
  if (!previous) return "";
  const text = escapeHtml(`第 ${Number(counterRound) || 1} 轮还价 · 上次：${previous.fromName || ""} ${previous.summary || ""}`);
  return `<p class="trade-history" title="${text}">${text}</p>`;
}

export function openTradeComposer(preferredTargetId = null, preselectRequestLotId = null, shopSelection = null) {
  if (state.incomingTrade || !state.game || ["income", "final"].includes(state.game.phase)) return;
  if (state.game.outgoingPendingTrade) {
    openWaitingTradeModal(state.game.outgoingPendingTrade);
    return;
  }
  if (state.tradeDraft.previousTradeId === state.game.activeCounterTradeId && state.game.activeCounterTradeId) {
    resumeTradeComposer();
    return;
  }
  const targets = getOtherPlayers();
  if (!targets.length) return;
  const busy = new Set(state.game.busyTradePlayerIds);
  const available = targets.filter(({ id }) => !busy.has(id));
  const targetId = (available.find(({ id }) => id === preferredTargetId) || available[0] || targets[0]).id;
  state.tradeDraft = makeEmptyTradeDraft(targetId);
  activeTradeTab = "offer";
  if (targetId === preferredTargetId && Number.isInteger(preselectRequestLotId)) {
    state.tradeDraft.requestLots.add(preselectRequestLotId);
    activeTradeTab = "request";
  }
  if (targetId === preferredTargetId && shopSelection) {
    const field = shopSelection.offer ? "offerShops" : "requestShops";
    state.tradeDraft[field][shopSelection.id] = 1;
    if (!shopSelection.offer) activeTradeTab = "request";
  }
  state.tradeComposerTitle = "发起交易";
  resumeTradeComposer();
}

export function openTradeComposerFromCounter(proposal) {
  if (!getPlayerById(proposal.fromId)) {
    closeTradeModal();
    return;
  }
  state.incomingTrade = null;
  setIncomingTradePeek(false);
  activeTradeTab = "offer";
  state.tradeComposerTitle = `向 ${proposal.fromName} 还价`;
  state.tradeDraft = {
    targetId: proposal.fromId,
    previousTradeId: proposal.id,
    counterRound: (Number(proposal.counterRound) || 0) + 1,
    history: [...(proposal.history || []), {
      round: Number(proposal.counterRound) || 0,
      fromName: proposal.fromName,
      toName: proposal.toName || getSelfPlayer()?.name,
      summary: `出 ${tradeSideText(proposal.offer)} 换 ${tradeSideText(proposal.request)}`,
    }],
    offerLots: new Set(proposal.request.lots),
    offerShops: { ...proposal.request.shops },
    offerCash: proposal.request.cash,
    requestLots: new Set(proposal.offer.lots),
    requestShops: { ...proposal.offer.shops },
    requestCash: proposal.offer.cash,
  };
  if (!counterClock || counterClock.tradeId !== proposal.id) {
    const rem = Number(state.game?.activeCounterRemainingMs);
    counterClock = { tradeId: proposal.id, deadlineMs: Date.now() + (rem > 0 ? rem : 60_000) };
  }
  resumeTradeComposer();
}

export function suspendTradeComposer() {
  tradeModalEl.setAttribute("aria-hidden", "true");
  updateCounterCountdownUI();
}

export function resumeTradeComposer() {
  tradeTitleEl.textContent = state.tradeComposerTitle;
  tradeFooterEl.hidden = false;
  composerAssetKey = undefined;
  tradeModalEl.setAttribute("aria-hidden", "false");
  refreshTradeComposerIfOpen();
  updateCounterCountdownUI();
}

function clampDraftToAssets(selfPlayer, targetPlayer, selfCash, targetCash) {
  state.tradeDraft.offerCash = Math.min(state.tradeDraft.offerCash, selfCash);
  state.tradeDraft.requestCash = Math.min(state.tradeDraft.requestCash, targetCash);

  const selfLots = new Set(getPlayerLotIds(selfPlayer.id));
  const targetLots = new Set(getPlayerLotIds(targetPlayer.id));
  for (const id of [...state.tradeDraft.offerLots]) {
    if (!selfLots.has(id)) state.tradeDraft.offerLots.delete(id);
  }
  for (const id of [...state.tradeDraft.requestLots]) {
    if (!targetLots.has(id)) state.tradeDraft.requestLots.delete(id);
  }
}

function renderSidePanel({
  title,
  cash,
  maxCash,
  cashField,
  lots,
  selectedLots,
  lotSetField,
  shopGroups,
  selectedShops,
  shopMapField,
}) {
  const lotChips = lots.length
    ? lots.map((id) => {
      const sel = selectedLots.has(id);
      const shop = state.game?.placedShops?.[id];
      const lotInfo = LOTS_BY_ID.get(id);
      const dotColor = DISTRICT_DOT_COLORS[lotInfo?.districtId] || "#B88B58";
      const tag = shop ? `#${id}·${shop.name}` : `#${id}`;
      return `
        <button type="button" class="trade-chip${sel ? " is-selected" : ""}" data-lot-set="${lotSetField}" data-lot-id="${id}" title="${escapeHtml(lotInfo?.districtName || "")}">
          <span class="trade-lot-dot" style="background:${dotColor}" aria-hidden="true"></span>
          <span>${escapeHtml(tag)}</span>
        </button>
      `;
    }).join("")
    : `<span class="ledger-note">暂无可交易地块</span>`;

  const shopRows = shopGroups.length
    ? shopGroups.map((shop) => {
      const qty = selectedShops[shop.id] || 0;
      return `
        <div class="trade-shop-row${qty > 0 ? " is-selected" : ""}">
          <span class="trade-shop-left">
            <img class="trade-shop-thumb" src="${shop.image}" alt="${escapeHtml(shop.name)}" />
            <span class="trade-shop-name">${escapeHtml(shop.name)} <small>(满${shop.size} · 共${shop.count}张)</small></span>
          </span>
          <span class="stepper">
            <button type="button" class="stepper-btn" data-shop-map="${shopMapField}" data-shop-id="${shop.id}" data-step="-1" data-max="${shop.count}" ${qty <= 0 ? "disabled" : ""} aria-label="减少 ${escapeHtml(shop.name)}">−</button>
            <strong>${qty}</strong>
            <button type="button" class="stepper-btn" data-shop-map="${shopMapField}" data-shop-id="${shop.id}" data-step="1" data-max="${shop.count}" ${qty >= shop.count ? "disabled" : ""} aria-label="增加 ${escapeHtml(shop.name)}">+</button>
          </span>
        </div>
      `;
    }).join("")
    : `<span class="ledger-note">暂无手牌商铺</span>`;

  return `
    <div class="trade-side-panel">
      <div class="trade-cash-box" data-cash-group>
        <div class="trade-cash-heading">
          <span class="field-label">现金筹码</span>
          <span class="trade-cash-meta">
            <small class="trade-cash-cap">可用 ¥${formatMoney(maxCash)}</small>
            <strong class="trade-cash-amount">¥${formatMoney(cash)}</strong>
          </span>
        </div>
        <div class="trade-cash-steps" role="group" aria-label="${escapeHtml(title)}现金步进">
          ${cashSteps.map((step) => `<button type="button" data-cash-step="${step}">${step < 0 ? "−" : "+"}${Math.abs(step)}万</button>`).join("")}
          <button type="button" data-cash-step="clear">清零</button>
        </div>
        <input type="range" min="0" max="${maxCash}" step="1" value="${cash}" data-cash-field="${cashField}" aria-label="${escapeHtml(title)}现金" />
      </div>

      <div class="trade-section">
        <div class="trade-section-head">
          <span class="field-label">名下地块（可多选）</span>
          <span class="trade-section-hint">${lots.length ? `已选 ${selectedLots.size}/${lots.length}` : ""}</span>
        </div>
        <div class="trade-chip-group">${lotChips}</div>
      </div>

      <div class="trade-section">
        <div class="trade-section-head">
          <span class="field-label">手中商铺</span>
          <span class="trade-section-hint">${shopGroups.length ? "点 + / − 调整数量" : ""}</span>
        </div>
        <div class="trade-shop-list">${shopRows}</div>
      </div>
    </div>
  `;
}

function buildRemovableSummaryChips(side, sideKey) {
  const chips = [];
  if (side.cash > 0) {
    chips.push(`<button type="button" class="summary-chip is-cash" data-remove-side="${sideKey}" data-remove-kind="cash" title="点击移除">¥${formatMoney(side.cash)} ×</button>`);
  }
  for (const id of side.lots || []) {
    const shop = state.game?.placedShops?.[id];
    const label = shop ? `#${id}·${shop.name}` : `#${id}`;
    chips.push(`<button type="button" class="summary-chip" data-remove-side="${sideKey}" data-remove-kind="lot" data-remove-id="${id}" title="点击移除">${escapeHtml(label)} ×</button>`);
  }
  for (const [shopId, count] of Object.entries(side.shops || {})) {
    const name = SHOP_BY_ID[shopId]?.name || shopId;
    chips.push(`<button type="button" class="summary-chip" data-remove-side="${sideKey}" data-remove-kind="shop" data-remove-id="${shopId}" title="点击移除">${escapeHtml(name)}×${count} ×</button>`);
  }
  return chips.length ? chips.join("") : `<span class="summary-empty">未选择筹码</span>`;
}

function renderComposer() {
  const selfPlayer = getSelfPlayer();
  const targets = getOtherPlayers();
  const targetPlayer = getPlayerById(state.tradeDraft.targetId) || targets[0];
  if (!selfPlayer || !targetPlayer) return;

  const busy = new Set(state.game?.busyTradePlayerIds);
  const counterId = state.tradeDraft.previousTradeId;
  const allBusy = !counterId && targets.every(({ id }) => busy.has(id));
  const selfBusy = !counterId && busy.has(selfPlayer.id);
  state.tradeDraft.targetId = targetPlayer.id;
  const selfCash = Math.min(TRADE_CASH_LIMIT, state.game?.cash ?? selfPlayer.cash ?? 0);
  const targetCash = Math.min(TRADE_CASH_LIMIT, targetPlayer.cash ?? 0);
  clampDraftToAssets(selfPlayer, targetPlayer, selfCash, targetCash);
  const selfLots = getPlayerLotIds(selfPlayer.id);
  const targetLots = getPlayerLotIds(targetPlayer.id);
  const selfShops = groupShopCards(state.game?.shopCards || []);
  const targetShops = groupShopCards(state.game?.publicShopHands?.[targetPlayer.id] || []);

  for (const [selected, groups] of [[state.tradeDraft.offerShops, selfShops], [state.tradeDraft.requestShops, targetShops]]) {
    for (const [id, count] of Object.entries(selected)) {
      const available = groups.find((shop) => shop.id === id)?.count || 0;
      if (available) selected[id] = Math.min(count, available);
      else delete selected[id];
    }
  }

  const payload = serializeDraft();
  const offerBadge = countSideItems(payload.offer);
  const requestBadge = countSideItems(payload.request);

  const targetPills = targets.map((p) => {
    const colorHex = PLAYER_PALETTE[p.color]?.hex || "#888";
    const active = p.id === targetPlayer.id;
    const isBusy = busy.has(p.id) && !(counterId && active);
    return `
      <button type="button" class="trade-target-btn${active ? " is-active" : ""}" data-trade-target="${p.id}" ${isBusy || (counterId && !active) ? "disabled" : ""}>
        <span class="trade-dot" style="background:${colorHex}"></span>
        <span class="trade-target-name">${escapeHtml(p.name)}</span>
        ${isBusy ? '<small class="trade-target-status">交易中</small>' : `<small>¥${formatMoney(p.cash ?? 5)}</small>`}
      </button>
    `;
  }).join("");

  const activePanelHtml = activeTradeTab === "offer"
    ? renderSidePanel({
      title: "我方给出",
      cash: state.tradeDraft.offerCash,
      maxCash: selfCash,
      cashField: "offerCash",
      lots: selfLots,
      selectedLots: state.tradeDraft.offerLots,
      lotSetField: "offerLots",
      shopGroups: selfShops,
      selectedShops: state.tradeDraft.offerShops,
      shopMapField: "offerShops",
    })
    : renderSidePanel({
      title: `向 ${targetPlayer.name} 交换`,
      cash: state.tradeDraft.requestCash,
      maxCash: targetCash,
      cashField: "requestCash",
      lots: targetLots,
      selectedLots: state.tradeDraft.requestLots,
      lotSetField: "requestLots",
      shopGroups: targetShops,
      selectedShops: state.tradeDraft.requestShops,
      shopMapField: "requestShops",
    });

  tradeBodyEl.classList.add("is-composer");
  const previousScroll = tradeBodyEl.querySelector(".trade-scroll-pane")?.scrollTop ?? 0;
  tradeBodyEl.innerHTML = `
    <div class="trade-sticky-top">
      ${counterHistoryHtml(state.tradeDraft)}
      <div class="trade-targets" role="tablist" aria-label="选择交易对象">${targetPills}</div>
      ${allBusy ? '<p class="trade-busy-note" role="status">其他掌柜都在交易中，请稍候…</p>'
    : selfBusy ? '<p class="trade-busy-note" role="status">你当前正有一笔进行中的交易，请先处理完再发起新交易。</p>' : ""}
      <div class="trade-toolbar">
        <div class="trade-tabs" role="tablist" aria-label="切换筹码归属">
          <button type="button" class="trade-tab${activeTradeTab === "offer" ? " is-active" : ""}" data-trade-tab="offer" role="tab" aria-selected="${activeTradeTab === "offer"}">
            <span>我方给出</span>
            ${offerBadge ? `<em class="trade-tab-badge">${offerBadge}</em>` : ""}
          </button>
          <button type="button" class="trade-tab${activeTradeTab === "request" ? " is-active" : ""}" data-trade-tab="request" role="tab" aria-selected="${activeTradeTab === "request"}">
            <span>向 ${escapeHtml(targetPlayer.name)} 要</span>
            ${requestBadge ? `<em class="trade-tab-badge">${requestBadge}</em>` : ""}
          </button>
        </div>
        <button class="btn btn-gold btn-xs trade-map-pick-button" type="button" id="startTradeMapPick"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/></svg><span>地图选地</span></button>
      </div>
    </div>
    <div class="trade-scroll-pane">
      ${activePanelHtml}
      <p class="inline-error" id="tradeError"></p>
    </div>
  `;

  tradeBodyEl.querySelector(".trade-scroll-pane").scrollTop = previousScroll;
  bindComposerEvents();
  updateComposerSummary();
}

function bindComposerEvents() {
  tradeBodyEl.querySelectorAll("[data-trade-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.tradeTarget === state.tradeDraft.targetId) return;
      const { offerLots, offerCash, offerShops } = state.tradeDraft;
      state.tradeDraft = { ...makeEmptyTradeDraft(btn.dataset.tradeTarget), offerLots, offerCash, offerShops };
      state.tradeComposerTitle = "发起交易";
      tradeTitleEl.textContent = state.tradeComposerTitle;
      renderComposer();
    });
  });

  tradeBodyEl.querySelectorAll("[data-trade-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextTab = btn.dataset.tradeTab;
      if (nextTab === activeTradeTab) return;
      activeTradeTab = nextTab;
      renderComposer();
    });
  });

  tradeBodyEl.querySelector("#startTradeMapPick").addEventListener("click", () => activeCallbacks.onMapPick?.());

  tradeBodyEl.querySelectorAll("[data-cash-group]").forEach((group) => {
    const input = group.querySelector("[data-cash-field]");
    const label = group.querySelector(".trade-cash-amount");
    const buttons = group.querySelectorAll("[data-cash-step]");
    const field = input.dataset.cashField;
    const max = Number(input.max);
    const update = (value) => {
      const clamped = Math.max(0, Math.min(max, value));
      state.tradeDraft[field] = clamped;
      input.value = clamped;
      label.textContent = `¥${formatMoney(clamped)}`;
      buttons.forEach((btn) => {
        const step = btn.dataset.cashStep;
        const next = step === "clear" ? 0 : clamped + Number(step);
        btn.disabled = next === clamped || next < 0 || next > max;
      });
      updateTabBadges();
      updateComposerSummary();
    };
    input.disabled = max === 0;
    input.addEventListener("input", () => update(Number(input.value)));
    buttons.forEach((btn) => btn.addEventListener("click", () => {
      const step = btn.dataset.cashStep;
      update(step === "clear" ? 0 : state.tradeDraft[field] + Number(step));
    }));
    update(state.tradeDraft[field]);
  });

  tradeBodyEl.querySelectorAll("[data-lot-set]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const set = state.tradeDraft[btn.dataset.lotSet];
      const id = Number(btn.dataset.lotId);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      renderComposer();
    });
  });

  tradeBodyEl.querySelectorAll("[data-shop-map]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const map = state.tradeDraft[btn.dataset.shopMap];
      const shopId = btn.dataset.shopId;
      const step = Number(btn.dataset.step);
      const max = Number(btn.dataset.max);
      const next = Math.max(0, Math.min(max, (map[shopId] || 0) + step));
      if (next === 0) delete map[shopId];
      else map[shopId] = next;
      renderComposer();
    });
  });
}

function updateTabBadges() {
  const payload = serializeDraft();
  const counts = { offer: countSideItems(payload.offer), request: countSideItems(payload.request) };
  tradeBodyEl.querySelectorAll("[data-trade-tab]").forEach((tab) => {
    const key = tab.dataset.tradeTab;
    const count = counts[key] || 0;
    let badge = tab.querySelector(".trade-tab-badge");
    if (count > 0) {
      if (!badge) {
        badge = document.createElement("em");
        badge.className = "trade-tab-badge";
        tab.appendChild(badge);
      }
      badge.textContent = String(count);
    } else if (badge) {
      badge.remove();
    }
  });
}

function updateComposerSummary() {
  const payload = serializeDraft();
  const valid = hasDraftContent(payload);
  const busy = state.game?.busyTradePlayerIds || [];
  const blocked = !state.tradeDraft.previousTradeId
    && (busy.includes(state.playerId) || busy.includes(state.tradeDraft.targetId));
  submitTradeButton.disabled = !valid || blocked || submittingDraft === state.tradeDraft;
  clearTradeDraftButton.disabled = !valid || submittingDraft === state.tradeDraft;
  const pickBtn = tradeBodyEl.querySelector("#startTradeMapPick");
  if (pickBtn) pickBtn.disabled = submittingDraft === state.tradeDraft;

  tradeSummaryBarEl.innerHTML = `
    <div class="trade-summary-row">
      <strong class="summary-tag is-offer">我出</strong>
      <div class="summary-chips">${buildRemovableSummaryChips(payload.offer, "offer")}</div>
    </div>
    <div class="trade-summary-row">
      <strong class="summary-tag is-request">换回</strong>
      <div class="summary-chips">${buildRemovableSummaryChips(payload.request, "request")}</div>
    </div>
    ${tradeIncomeHtml(payload.offer, payload.request, state.tradeDraft.targetId)}
  `;

  tradeSummaryBarEl.querySelectorAll("[data-remove-side]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sideKey = btn.dataset.removeSide;
      const kind = btn.dataset.removeKind;
      const id = btn.dataset.removeId;
      if (kind === "cash") {
        state.tradeDraft[sideKey === "offer" ? "offerCash" : "requestCash"] = 0;
      } else if (kind === "lot") {
        state.tradeDraft[sideKey === "offer" ? "offerLots" : "requestLots"].delete(Number(id));
      } else if (kind === "shop") {
        delete state.tradeDraft[sideKey === "offer" ? "offerShops" : "requestShops"][id];
      }
      renderComposer();
    });
  });
}

async function submitComposerTrade() {
  const draft = state.tradeDraft;
  const payload = serializeDraft();
  if (submitTradeButton.disabled || submittingDraft || !hasDraftContent(payload)) return;
  const errEl = tradeBodyEl.querySelector("#tradeError");
  if (errEl) errEl.textContent = "";
  submittingDraft = draft;
  updateComposerSummary();

  const reply = await activeCallbacks.onSubmitTrade?.({
    targetId: draft.targetId,
    trade: payload,
    counterHistory: draft.history ? {
      tradeId: draft.previousTradeId,
      counterRound: draft.counterRound,
      history: draft.history,
    } : undefined,
  });
  submittingDraft = null;
  if (state.tradeDraft !== draft || state.incomingTrade) return;

  if (!reply?.ok) {
    updateComposerSummary();
    const currentError = tradeBodyEl.querySelector("#tradeError");
    if (currentError) currentError.textContent = reply?.error || "交易发送失败。";
    return;
  }
  closeTradeModal({ cancelCounter: false, resumeComposer: false });
}

function incomingSideHtml(side, { clickableLots = false } = {}) {
  const parts = [];
  if (side.cash > 0) parts.push(`<span class="incoming-pill is-cash">现金 ¥${formatMoney(side.cash)}</span>`);
  for (const id of side.lots || []) {
    const shop = state.game?.placedShops?.[id];
    const label = `地块 #${id}${shop ? `·${escapeHtml(shop.name)}` : ""}`;
    if (clickableLots) {
      parts.push(`<button type="button" class="incoming-pill is-lot-link" data-locate-lot="${id}" title="在地图上定位该地块">${label}</button>`);
    } else {
      parts.push(`<span class="incoming-pill">${label}</span>`);
    }
  }
  for (const [shopId, count] of Object.entries(side.shops || {})) {
    const shopInfo = SHOP_BY_ID[shopId];
    const name = shopInfo?.name || shopId;
    const cap = shopInfo?.size ? `(满${shopInfo.size})` : "";
    parts.push(`<span class="incoming-pill">${escapeHtml(name)}${cap} ×${count}</span>`);
  }
  return parts.length ? `<div class="incoming-pills">${parts.join("")}</div>` : `<span class="summary-empty">无</span>`;
}

function openWaitingTradeModal(proposal) {
  waitingTradeId = proposal.id;
  tradeBodyEl.classList.remove("is-composer");
  tradeTitleEl.textContent = "报价已发出";
  tradeFooterEl.hidden = true;
  tradeBodyEl.innerHTML = `
    <div class="trade-waiting-card">
      <strong>正在等待 ${escapeHtml(proposal.toName)} 回应你的报价</strong>
      <div class="incoming-trade-box">
        <div class="incoming-col is-give"><div class="trade-side-head">我方给出</div>${incomingSideHtml(proposal.offer)}</div>
        <div class="incoming-col is-gain"><div class="trade-side-head">我方换回</div>${incomingSideHtml(proposal.request)}</div>
      </div>
    </div>
    <p class="inline-error" id="cancelTradeError" role="status" hidden></p>
    <div class="incoming-trade-actions">
      <button class="btn btn-cream" data-peek-outgoing-trade type="button">先看地图</button>
      <button class="btn btn-coral" data-cancel-outgoing-trade type="button">撤回报价</button>
    </div>
  `;
  tradeBodyEl.querySelector("[data-peek-outgoing-trade]").addEventListener("click", () => closeTradeModal());
  const cancelButton = tradeBodyEl.querySelector("[data-cancel-outgoing-trade]");
  cancelButton.addEventListener("click", async () => {
    cancelButton.disabled = true;
    const reply = await activeCallbacks.onCancelTradeProposal?.(proposal.id);
    if (waitingTradeId !== proposal.id || !cancelButton.isConnected) return;
    if (reply?.ok) {
      closeTradeModal();
    } else {
      cancelButton.disabled = false;
      const error = tradeBodyEl.querySelector("#cancelTradeError");
      error.textContent = reply?.error || "撤回报价失败。";
      error.hidden = false;
    }
  });
  tradeModalEl.setAttribute("aria-hidden", "false");
  updateCounterCountdownUI();
}

export function openIncomingTradeModal(proposal) {
  const restoring = state.incomingTrade === proposal && state.incomingTradePeek.active;
  waitingTradeId = null;
  state.incomingTrade = proposal;
  setIncomingTradePeek(false);
  if (restoring) {
    tradeModalEl.setAttribute("aria-hidden", "false");
    updateCounterCountdownUI();
    return;
  }
  tradeBodyEl.classList.remove("is-composer");
  tradeTitleEl.textContent = `${proposal.fromName} 发来${proposal.isCounter ? "还价" : "交易提议"}`;
  tradeFooterEl.hidden = true;

  tradeBodyEl.innerHTML = `
    ${proposal.reason?.trim() ? `<p class="trade-reason">${escapeHtml(proposal.reason)}</p>` : ""}
    ${counterHistoryHtml(proposal)}
    <div id="incomingTradeIncome">${tradeIncomeHtml(proposal.request, proposal.offer, proposal.fromId)}</div>
    ${proposal.note ? `<p class="trade-counter-note">${escapeHtml(proposal.note)}</p>` : ""}
    <p class="ledger-note">请核对双方筹码（点地块号可定位查看），同意后将立即交割：</p>
    <div class="incoming-trade-box">
      <div class="incoming-col is-gain">
        <div class="trade-side-head"><span>${escapeHtml(proposal.fromName)} 给你</span></div>
        ${incomingSideHtml(proposal.offer, { clickableLots: true })}
      </div>
      <div class="incoming-col is-give">
        <div class="trade-side-head"><span>你需要给出</span></div>
        ${incomingSideHtml(proposal.request, { clickableLots: true })}
      </div>
    </div>
    <p class="inline-error" id="incomingTradeError" role="status" hidden></p>
    <div class="incoming-trade-actions">
      <button class="btn btn-mint" data-incoming-trade-peek type="button"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg><span>看地图</span></button>
      <button class="btn btn-cream" data-trade-response="decline" type="button">拒绝</button>
      <button class="btn btn-gold" data-trade-response="counter" type="button"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg><span>还价</span></button>
      <button class="btn btn-coral" data-trade-response="accept" type="button">同意成交</button>
    </div>
  `;

  tradeBodyEl.querySelector("[data-incoming-trade-peek]").addEventListener("click", peekIncomingTrade);
  tradeBodyEl.querySelectorAll("[data-locate-lot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lotId = Number(btn.dataset.locateLot);
      peekIncomingTrade();
      activeCallbacks.onLocateLot?.(lotId);
    });
  });
  const buttons = tradeBodyEl.querySelectorAll("[data-trade-response]");
  buttons.forEach((button) => button.addEventListener("click", async () => {
    buttons.forEach((action) => { action.disabled = true; });
    respondingToTrade = proposal;
    const response = button.dataset.tradeResponse;
    const reply = response === "counter"
      ? await activeCallbacks.onCounterTrade?.(proposal)
      : await activeCallbacks.onRespondTrade?.(proposal.id, response === "accept");
    if (respondingToTrade === proposal) respondingToTrade = null;
    if (state.incomingTrade !== proposal) return;
    if (!reply?.ok) {
      const error = tradeBodyEl.querySelector("#incomingTradeError");
      error.hidden = false;
      error.textContent = reply?.error || "处理交易失败。";
      buttons.forEach((action) => { action.disabled = false; });
      if (!state.incomingTradeQueue.some(({ id }) => id === proposal.id)) syncIncomingTrades();
      return;
    }
    if (response === "counter") openTradeComposerFromCounter(proposal);
    else closeTradeModal();
    syncIncomingTrades(undefined, { resolvedId: proposal.id });
  }));

  tradeModalEl.setAttribute("aria-hidden", "false");
  updateCounterCountdownUI();
}
