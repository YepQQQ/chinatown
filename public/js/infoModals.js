import { downloadPoster, generateEndgamePosterDataUrl, getCashTrend } from "./posterExport.js";
import { INCOME_TABLE, PLAYER_PALETTE, SHOP_TYPES } from "/shared/constants.js";
import { calculateIncomeRows, formatMoney } from "/shared/rules.js";
import { escapeHtml, getPlayerLotIds, getFallbackPortrait, getPortraitForPlayer, groupShopCards, isHost, state } from "./state.js";

const infoModalEl = document.querySelector("#infoModal");
const infoDialogEl = infoModalEl.querySelector(".ledger-modal");
const infoTitleEl = document.querySelector("#infoTitle");
const infoContentEl = document.querySelector("#infoContent");

let activeModalContext = null;

function merchantPortrait(player, index = 0) {
  const palette = PLAYER_PALETTE[player?.color];
  return `<span class="merchant-portrait" aria-hidden="true" style="--p-color:${palette?.hex || "#b68756"};background-image:url('${getPortraitForPlayer(player, index)}'),url('${getFallbackPortrait(index)}')"></span>`;
}

export function initInfoModal() {
  document.querySelector("#closeInfoButton")?.addEventListener("click", closeInfoModal);
  infoModalEl.addEventListener("click", (e) => {
    if (e.target === infoModalEl) closeInfoModal();
  });
}

export function closeInfoModal() {
  activeModalContext = null;
  infoModalEl.setAttribute("aria-hidden", "true");
}

function showModal(title, html, context = null) {
  activeModalContext = context;
  const isTabbed = context?.tabbed === true;
  infoDialogEl.classList.toggle("is-tabbed-modal", isTabbed);
  infoContentEl.classList.toggle("is-tabbed-body", isTabbed);
  infoTitleEl.textContent = title;
  infoContentEl.innerHTML = html;
  infoModalEl.setAttribute("aria-hidden", "false");
}

export function refreshInfoModalIfOpen() {
  if (infoModalEl.getAttribute("aria-hidden") !== "false" || !activeModalContext) return;
  if (activeModalContext.type === "income" && state.game?.phase === "income") {
    openIncomeSettlementModal(activeModalContext.callbacks);
  } else if (activeModalContext.type === "inspector" && state.game) {
    const latestPlayer = (state.room?.players || []).find((p) => p.id === activeModalContext.playerId);
    if (latestPlayer) openPlayerInspectorModal(latestPlayer, activeModalContext.callbacks);
  } else if (activeModalContext.tabbed) {
    const logCount = infoContentEl.querySelector(".info-log-count");
    const count = String(state.game?.eventLog?.length ?? 0);
    if (logCount.textContent !== count) logCount.textContent = count;
  }
}

function shopTierBadge(size) {
  return `<span class="modal-shop-tier" data-tier="${size}">满${size}</span>`;
}

function buildPayoutMatrixHtml() {
  const sizes = [1, 2, 3, 4, 5, 6];
  const tiers = sizes.slice(2).map((maxSize) => {
    const shops = SHOP_TYPES.filter(({ size }) => size === maxSize)
      .map(({ name, image }) => `<li><img src="${image}" alt="" width="22" height="22" /><span>${escapeHtml(name)}</span></li>`).join("");
    const payouts = sizes.map((size) => {
      if (size > maxSize) return '<div class="payout-step is-empty" aria-hidden="true">—</div>';
      const isComplete = size === maxSize;
      const income = isComplete ? INCOME_TABLE.complete[size] : INCOME_TABLE.incomplete[size];
      return `<div class="payout-step${isComplete ? " is-complete" : ""}">
        <span>${size}格</span>
        <strong>${formatMoney(income)}</strong>
      </div>`;
    }).join("");
    return `
      <li class="payout-tier-card">
        <div class="payout-tier-head">
          ${shopTierBadge(maxSize)}
          <ul class="payout-shops">${shops}</ul>
        </div>
        <div class="payout-tier-steps">${payouts}</div>
      </li>
    `;
  }).join("");

  return `
    <ul class="payout-tier-list" role="list" aria-label="商铺年度收益">${tiers}</ul>
    <p class="payout-footnote"><strong>金色为满级收益</strong>；超出满级格数拆为满级主店与独立分店分别结算。</p>
  `;
}

export function openPayoutCardModal() {
  showModal("收益速查表", buildPayoutMatrixHtml());
}

function buildRulesHtml() {
  return `
    ${buildPayoutMatrixHtml()}
    <p class="ledger-note">
      <strong>核心玩法（共 6 年）</strong>
      每年先选留地契，再领商铺牌，在自己的空地开店。玩家可自由交易现金、地块（含已开店铺）和手牌商铺。
      全员确认开店后按连片规模结算收入。第 6 年结算后，现金最多者获胜。
    </p>
    <p class="ledger-note">
      <strong>店铺连片</strong>须是同一玩家的同类商铺，在同一大区内正交相邻。每种商铺的牌数为满级格数加 3。
      例如 4 格相邻茶馆按 3 格满级店 ¥5万和 1 格独立店 ¥1万结算，共 ¥6万。
    </p>
  `;
}

function buildEventLogHtml() {
  const events = state.game?.eventLog || [];
  if (!events.length) {
    return `<p class="ledger-note">本局暂无记录。</p>`;
  }
  const items = events.map((ev) => `
    <li class="event-item">
      <span class="event-round">第${ev.round}轮</span>
      <span>${escapeHtml(ev.text)}</span>
    </li>
  `).join("");
  return `<ul class="event-list">${items}</ul>`;
}

export function openRulesAndLogModal(initialTab = "rules") {
  const tabHtml = (tab) => tab === "log" ? buildEventLogHtml() : buildRulesHtml();
  if (!state.game) {
    showModal(
      initialTab === "log" ? "本局经营记录" : "唐人街规则与收益表",
      tabHtml(initialTab),
    );
    return;
  }

  const tab = initialTab === "log" ? "log" : "rules";
  showModal(
    "商号账簿",
    `
      <div class="info-tabs-bar">
        <div class="info-tabs" role="group" aria-label="商号账簿视图">
          <button type="button" class="info-tab${tab === "rules" ? " is-active" : ""}" data-info-tab="rules" aria-pressed="${tab === "rules"}" aria-controls="infoTabPane">规则与收益表</button>
          <button type="button" class="info-tab${tab === "log" ? " is-active" : ""}" data-info-tab="log" aria-pressed="${tab === "log"}" aria-controls="infoTabPane">对局日志 (<span class="info-log-count">${state.game.eventLog?.length ?? 0}</span>)</button>
        </div>
      </div>
      <div class="info-tab-pane" id="infoTabPane" tabindex="0">${tabHtml(tab)}</div>
    `,
    { type: "rules", tabbed: true },
  );

  const pane = infoContentEl.querySelector(".info-tab-pane");
  const buttons = infoContentEl.querySelectorAll("[data-info-tab]");
  buttons.forEach((button) => {
    button.addEventListener("click", () => {
      buttons.forEach((tabButton) => {
        const isActive = tabButton === button;
        tabButton.classList.toggle("is-active", isActive);
        tabButton.setAttribute("aria-pressed", String(isActive));
      });
      pane.innerHTML = tabHtml(button.dataset.infoTab);
      pane.scrollTop = 0;
    });
  });
}

export function openPlayerInspectorModal(player, callbacks = {}) {
  const { onTradeWith, isTerritoryHighlighted, onToggleTerritoryHighlight } = callbacks;
  const game = state.game;
  const lots = getPlayerLotIds(player.id);
  const handCards = game?.publicShopHands?.[player.id] || [];
  const handShops = groupShopCards(handCards).sort((a, b) => b.count - a.count || b.size - a.size);
  const cash = player.id === state.playerId && game ? game.cash : (player.cash ?? 5);
  const playerIndex = (state.room?.players || []).findIndex((entry) => entry.id === player.id);

  // Compute live chains and income summary for this player
  const allChains = calculateIncomeRows(game?.placedShops || {});
  const playerChains = allChains
    .filter((row) => row.playerId === player.id)
    .sort((a, b) => b.income - a.income || b.size - a.size || a.lotIds[0] - b.lotIds[0]);
  const summary = game?.playerIncomeSummary?.[player.id];
  const currentIncome = summary
    ? summary.currentEstimated
    : playerChains.reduce((sum, row) => sum + row.income, 0);
  const lastRoundIncome = summary ? summary.lastRound : null;
  const settledThisRound = Boolean(summary?.settledThisRound || game?.incomeSettled);

  const emptySectionHtml = '<p class="inspector-empty">暂无</p>';
  const handSummaryHtml = handShops.length
    ? `<ul class="inspector-hand-grid">${handShops.map((shop) => `
        <li class="inspector-hand-card">
          <img src="${escapeHtml(shop.image)}" alt="" width="26" height="26" />
          <div class="inspector-hand-copy">
            <strong>${escapeHtml(shop.name)}</strong>
            ${shopTierBadge(shop.size)}
          </div>
          <strong class="inspector-hand-count${shop.count >= 2 ? " is-stacked" : ""}">×${shop.count}</strong>
        </li>
      `).join("")}</ul>`
    : emptySectionHtml;

  const placedSummaryHtml = playerChains.length
    ? `<div class="inspector-shop-list">${playerChains.map((row) => `
        <div class="inspector-shop-item">
          <div class="inspector-shop-copy">
            <strong>${escapeHtml(row.shopName)}</strong>
            <small class="inspector-shop-size">${row.size}/${row.maxSize}</small>
            ${row.complete ? '<small class="chain-badge">满级</small>' : ""}
            <small class="inspector-shop-lots">${row.lotIds.map((id) => `#${id}`).join(" ")}</small>
          </div>
          <strong class="inspector-shop-income">+¥${formatMoney(row.income)}/年</strong>
        </div>
      `).join("")}</div>`
    : emptySectionHtml;

  const lotSummaryHtml = lots.length
    ? `<ul class="inspector-lot-chips">${lots.map((id) => {
        const occupied = Boolean(game?.placedShops?.[id]);
        const status = occupied ? "已开店" : "空地";
        return `<li class="inspector-lot-chip${occupied ? " is-occupied" : ""}" title="${status}">#${id}<span class="inspector-lot-status"> ${status}</span></li>`;
      }).join("")}</ul>`
    : emptySectionHtml;

  const placedCount = playerChains.reduce((sum, row) => sum + row.lotIds.length, 0);
  const highlighted = Boolean(isTerritoryHighlighted?.(player.id));

  const html = `
    <div class="inspector-head">
      <div class="inspector-identity">
        ${merchantPortrait(player, Math.max(playerIndex, 0))}
        <div class="inspector-title-wrap">
          <strong class="inspector-name">${escapeHtml(player.name)}${player.id === state.playerId ? " · 我" : ""}</strong>
          <span class="inspector-sub">名下 ${lots.length} 块地 · 已开 ${placedCount} 格店铺</span>
        </div>
      </div>
      <div class="inspector-actions">
        ${onToggleTerritoryHighlight && lots.length
          ? `<button class="btn ${highlighted ? "btn-gold" : "btn-cream"} btn-xs" id="inspectHighlightBtn" type="button">${highlighted ? "取消高亮" : "高亮领地"}</button>`
          : ""}
        ${player.id !== state.playerId && game?.phase !== "final" && !state.incomingTrade
          ? `<button class="btn btn-mint btn-xs" id="inspectTradeBtn" type="button">向 TA 发起交易</button>`
          : ""}
      </div>
    </div>

    <div class="inspector-metrics">
      <div class="inspector-metric-card is-cash">
        <span class="metric-label">当前现金</span>
        <strong class="metric-value">¥${formatMoney(cash)}</strong>
      </div>
      <div class="inspector-metric-card is-current">
        <span class="metric-label">${settledThisRound ? "今年实得收入" : "今年预计收入"}</span>
        <strong class="metric-value">+¥${formatMoney(currentIncome)}</strong>
      </div>
      <div class="inspector-metric-card is-last">
        <span class="metric-label">上一年收入</span>
        <strong class="metric-value">${lastRoundIncome === null ? "暂无" : `+¥${formatMoney(lastRoundIncome)}`}</strong>
      </div>
    </div>

    <section class="inspector-section">
      <h4>手中商铺 <span>· ${handCards.length} 张</span></h4>
      ${handSummaryHtml}
    </section>
    <section class="inspector-section">
      <h4>已开店铺 <span>· ${placedCount} 格</span></h4>
      ${placedSummaryHtml}
    </section>
    <section class="inspector-section">
      <div class="inspector-section-head">
        <h4>名下地块 <span>· ${lots.length} 块</span></h4>
        ${placedCount ? '<span class="inspector-lot-key">已开店</span>' : ""}
      </div>
      ${lotSummaryHtml}
    </section>
  `;

  showModal(
    `${player.name} 的商号清单`,
    html,
    { type: "inspector", playerId: player.id, callbacks },
  );
  infoContentEl.querySelector("#inspectHighlightBtn")?.addEventListener("click", () => {
    onToggleTerritoryHighlight?.(player.id);
    closeInfoModal();
  });
  infoContentEl.querySelector("#inspectTradeBtn")?.addEventListener("click", () => {
    closeInfoModal();
    onTradeWith?.(player.id);
  });
}

export function openIncomeSettlementModal(callbacks = {}) {
  const { onAgreeNextRound, onCancelAgreeNextRound } = callbacks;
  const game = state.game;
  const players = state.room?.players || [];
  const rows = game?.incomeRows || [];
  const readySet = new Set(game?.nextRoundReadyPlayerIds || game?.readyPlayerIds || []);

  // Group settlement details per player, sorted by current year's income descending (tie-break by seat order)
  const playerGroups = players.map((player, index) => {
    const playerRows = rows
      .filter((r) => r.playerId === player.id)
      .sort((a, b) => b.income - a.income || b.size - a.size || a.lotIds[0] - b.lotIds[0]);
    const income = playerRows.reduce((s, r) => s + r.income, 0);
    const totalCash = player.id === state.playerId ? game.cash : (player.cash ?? 5);
    return { player, index, playerRows, income, totalCash };
  }).sort((a, b) => b.income - a.income || a.index - b.index);

  const groupedCardsHtml = playerGroups.map(({ player, index, playerRows, income, totalCash }) => {
    const palette = PLAYER_PALETTE[player?.color];
    const itemsHtml = playerRows.length
      ? `<div class="settlement-shop-rows">${playerRows.map((row) => `
          <div class="settlement-shop-row">
            <div class="settlement-shop-main">
              <strong>${escapeHtml(row.shopName)}</strong>
              <span class="settlement-scale">(${row.size}/${row.maxSize})</span>
              ${row.complete ? '<span class="chain-badge">满级连锁</span>' : ""}
              <span class="settlement-lots">#${row.lotIds.join("·")}</span>
            </div>
            <strong class="settlement-row-income">+¥${formatMoney(row.income)}</strong>
          </div>
        `).join("")}</div>`
      : `<div class="settlement-empty">本年暂无营业商铺</div>`;

    return `
      <section class="settlement-player-card" style="--p-color:${palette?.hex || "#b68756"}">
        <header class="settlement-player-head">
          <div class="settlement-player-id">
            ${merchantPortrait(player, index)}
            <div class="settlement-player-copy">
              <strong>${escapeHtml(player.name)}${player.id === state.playerId ? " · 我" : ""}</strong>
              <span>结算后总现金 ¥${formatMoney(totalCash)}</span>
            </div>
          </div>
          <strong class="income-badge${income === 0 ? " is-zero" : ""}">+¥${formatMoney(income)}</strong>
        </header>
        ${itemsHtml}
      </section>
    `;
  }).join("");

  const readyCount = readySet.size;
  const waitingNames = players
    .filter((p) => !readySet.has(p.id))
    .map((p) => p.name);

  const votePillsHtml = players.map((player) => {
    const confirmed = readySet.has(player.id);
    const colorHex = PLAYER_PALETTE[player.color]?.hex || "#b68756";
    return `
      <span class="vote-pill${confirmed ? " is-ready" : ""}">
        <span class="vote-dot" style="background:${colorHex}"></span>
        <span>${escapeHtml(player.name)}</span>
        <strong>${confirmed ? "✓" : "待确认"}</strong>
      </span>
    `;
  }).join("");

  const actionHtml = game.nextRoundConfirmed
    ? `
      <button class="btn btn-cream btn-xs" id="cancelAgreeNextBtn" type="button">取消确认</button>
      <button class="btn btn-coral" id="agreeNextBtn" type="button" disabled>已同意 · 等待全员 (${readyCount}/${players.length})</button>
    `
    : `
      <button class="btn btn-coral" id="agreeNextBtn" type="button">${game.round >= 6 ? "同意并查看最终排名" : `同意进入第 ${game.round + 1} 年`}</button>
    `;

  showModal(
    `第 ${game.round} 年按人收入明细`,
    `
      <div class="settlement-player-list">${groupedCardsHtml}</div>
      <div class="vote-status-box">
        <div class="vote-status-head">
          <strong>需全体玩家同意才能${game.round >= 6 ? "进入最终排名" : `进入第 ${game.round + 1} 年`}</strong>
          <span>${readyCount}/${players.length} 已同意${waitingNames.length ? ` · 等待 ${escapeHtml(waitingNames.join("、"))}` : ""}</span>
        </div>
        <div class="vote-pill-list">${votePillsHtml}</div>
      </div>
      <div class="settlement-actions">${actionHtml}</div>
    `,
    { type: "income", callbacks },
  );

  infoContentEl.querySelector("#agreeNextBtn")?.addEventListener("click", async () => {
    const btn = infoContentEl.querySelector("#agreeNextBtn");
    if (btn) btn.disabled = true;
    await onAgreeNextRound?.();
  });
  infoContentEl.querySelector("#cancelAgreeNextBtn")?.addEventListener("click", async () => {
    const btn = infoContentEl.querySelector("#cancelAgreeNextBtn");
    if (btn) btn.disabled = true;
    await onCancelAgreeNextRound?.();
  });
}

function getFinalTitles(scores, logs, incomeHistory) {
  const titles = Object.create(null);
  const tradeCounts = new Map(scores.map(({ playerId, name }) => [playerId, logs.filter((event) => {
    if (event.type !== "trade") return false;
    return [event.fromId, event.toId].includes(playerId)
      || event.text?.startsWith(`${name} 向 `)
      || event.text?.includes(` 向 ${name} 发起了交易提议。`)
      || event.text?.startsWith(`交易完成：${name}出：`);
  }).length]));
  const awards = [
    ["满级总店大王", (score) => score.completeCount, 1],
    ["唐人街地王", (score) => score.lotCount, 0],
    ["谈判鬼才", (score) => tradeCounts.get(score.playerId), 1],
  ];
  awards.forEach(([title, metric, minimum]) => {
    const best = Math.max(...scores.map(metric));
    const winner = scores.find((score) => metric(score) === best && !titles[score.playerId]);
    if (winner && best >= minimum) titles[winner.playerId] = title;
  });

  const remaining = scores.filter(({ playerId }) => !titles[playerId]);
  remaining.sort((a, b) => {
    const earningYears = ({ playerId }) => Object.values(incomeHistory)
      .filter((income) => income?.[playerId] > 0).length;
    return earningYears(b) - earningYears(a);
  });
  const fallback = ["稳健掌柜", "勤勉掌柜", "街坊掌柜", "实干掌柜", "巧手掌柜", "当家掌柜", "巧营掌柜", "开拓掌柜"];
  remaining.forEach(({ playerId }, index) => { titles[playerId] = fallback[index]; });
  return titles;
}

function buildFinalTrend(scores, players, incomeHistory) {
  const { ticks, series } = getCashTrend(scores, players, incomeHistory);
  const grid = ticks.map((tick, index) => {
    const y = 14 + index * 24;
    return `<path d="M51 ${y}H289" stroke="#dfd2b9" stroke-dasharray="3 4"/>
      <text x="45" y="${y + 3}" text-anchor="end">${formatMoney(tick)}</text>`;
  }).join("");
  const lines = series.map(({ color, points }) => {
    const coords = points.map(([x, y]) => [51 + x * 238, 14 + y * 72]);
    const [cx, cy] = coords.at(-1);
    return `<polyline points="${coords.map((point) => point.join(",")).join(" ")}"
      fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="${cx}" cy="${cy}" r="3.3" fill="${color}" stroke="#fff9ed" stroke-width="1"/>`;
  }).join("");
  const years = Array.from({ length: 7 }, (_, year) =>
    `<text x="${51 + year * 238 / 6}" y="106" text-anchor="middle">${year}年</text>`).join("");
  return `<section class="final-card">
    <h3>六年资产走势</h3>
    <svg viewBox="0 0 310 113" role="img" aria-label="第零至第六年现金走势">${grid}${lines}${years}</svg>
    <ul class="final-legend">${series.map(({ name, color }) =>
      `<li><i style="background:${color}"></i>${escapeHtml(name)}</li>`).join("")}</ul>
  </section>`;
}

function buildFinalAlmanac(logs, scores, incomeHistory) {
  const highlights = logs.filter(({ type, text }) => text && (
    (type === "trade" && /交易完成|交易成交/.test(text))
    || (type === "shop" && /满级|连成/.test(text) && !/撤回/.test(text))
  ));
  const earnings = Object.entries(incomeHistory).flatMap(([round, income]) =>
    scores.map(({ playerId, name }) => ({
      round: Number(round), amount: Number(income?.[playerId]) || 0, name,
    }))).filter(({ amount }) => amount > 0)
    .sort((a, b) => b.amount - a.amount || b.round - a.round);
  const moments = [
    ...earnings.slice(0, 2).map(({ round, amount, name }) => ({
      round, text: `${name} 年度收租 +${formatMoney(amount)}`,
    })),
    ...highlights,
    ...scores.filter(({ completeCount }) => completeCount > 0).map(({ name, completeCount }) => ({
      round: 6, text: `${name} 年终盘点 · 满级连锁 ${completeCount} 家`,
    })),
  ].slice(0, 6).sort((a, b) => a.round - b.round);
  return `<details class="final-card final-almanac"><summary>唐人街年鉴</summary>
    ${moments.length ? `<ul>${moments.map(({ round, text }) =>
      `<li><span>第 ${Number(round) || 1} 年</span>${escapeHtml(text)}</li>`).join("")}</ul>`
    : "<p>本局暂无经营高光记录。</p>"}
  </details>`;
}

export function openFinalRankingModal({ onReturnHome, onRestart }) {
  const scores = state.game?.finalScores || [];
  const players = state.room?.players || [];
  const incomeHistory = state.game?.incomeHistory || {};
  const logs = state.game?.logs || state.game?.eventLog || [];
  const titlesByPlayerId = getFinalTitles(scores, logs, incomeHistory);
  const rows = scores.map((s, index) => {
    const player = players.find((entry) => entry.id === s.playerId) || players.find((entry) => entry.name === s.name) || { color: s.color };
    return `
    <div class="podium-row rank-${s.rank}">
      ${s.rank === 1 ? '<img class="podium-crown" src="/assets/ac_v1/props/crown_badge.webp" alt="" />' : ""}
      <div class="podium-identity">
        <span class="podium-rank">${s.rank}</span>
        ${merchantPortrait(player, index)}
        <div class="podium-copy">
          <strong style="font-size:14.5px;">${escapeHtml(s.name)}${s.rank === 1 ? " · 首富" : ""}</strong>
          <span class="final-award">${escapeHtml(titlesByPlayerId[s.playerId])}</span>
          <div style="font-size:11px;color:var(--ink-muted);white-space:nowrap;">
            满级${s.completeCount}家 · 店铺${s.shopCount}格 · 地块${s.lotCount}块
          </div>
        </div>
      </div>
      <span class="podium-cash">¥ ${formatMoney(s.cash)}</span>
    </div>
  `;
  }).join("");

  showModal(
    "唐人街首富榜",
    `
      <div class="final-podium">
        <div class="final-confetti" aria-hidden="true">${Array.from({ length: 18 }, (_, i) =>
          `<i style="--paper-x:${(i * 29 + 7) % 100}%;--paper-delay:${(i % 9) * .145}s;--paper-color:${["#eab442", "#e26f54", "#79a77e"][i % 3]}"></i>`).join("")}</div>
        <div class="podium-list">${rows}</div>
      </div>
      ${buildFinalTrend(scores, players, incomeHistory)}
      ${buildFinalAlmanac(logs, scores, incomeHistory)}
      ${isHost()
        ? '<button class="btn btn-gold final-restart" id="finalRestartBtn" type="button">再来一局</button>'
        : '<p class="final-waiting">等待房主再来一局</p>'}
      <p class="inline-error" id="finalRestartError" role="status" hidden></p>
      <p class="inline-error" id="finalPosterError" role="status" hidden></p>
      <div class="final-actions">
        <button class="btn btn-cream final-save" id="finalSaveBtn" type="button" aria-expanded="false" aria-controls="finalPosterPreview">
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4"/></svg>
          保存战报长图
        </button>
        <button class="btn btn-cream" id="finalCloseBtn" type="button">再看一眼棋盘</button>
        <button class="btn btn-coral" id="finalHomeBtn" type="button">返回首页</button>
      </div>
      <section class="final-card final-preview" id="finalPosterPreview" hidden>
        <p role="status">已生成战报图，手机可长按图片保存发群</p>
        <button class="btn btn-cream" id="finalHidePosterBtn" type="button">收起预览</button>
        <img alt="唐人街六年经营战报" width="780" height="1320" />
      </section>
    `,
    { type: "final" },
  );

  const saveButton = infoContentEl.querySelector("#finalSaveBtn");
  const preview = infoContentEl.querySelector("#finalPosterPreview");
  const error = infoContentEl.querySelector("#finalPosterError");
  let posterUrl;
  saveButton.addEventListener("click", () => {
    error.hidden = true;
    try {
      posterUrl ||= generateEndgamePosterDataUrl({
        scores, players, incomeHistory, titlesByPlayerId,
        boardCanvas: document.querySelector("#boardCanvas"),
      });
      preview.querySelector("img").src = posterUrl;
      preview.hidden = false;
      saveButton.setAttribute("aria-expanded", "true");
      preview.scrollIntoView({ block: "nearest" });
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
        || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      if (!isIOS) {
        const date = new Date().toLocaleDateString("sv-SE").replaceAll("-", "");
        downloadPoster(posterUrl, `唐人街战报-${date}.png`);
      }
    } catch {
      error.textContent = preview.hidden ? "暂时无法生成战报，请重试。" : "下载失败，可以从预览保存图片。";
      error.hidden = false;
    }
  });
  infoContentEl.querySelector("#finalHidePosterBtn").addEventListener("click", () => {
    preview.hidden = true;
    saveButton.setAttribute("aria-expanded", "false");
    saveButton.focus();
  });

  const restartButton = infoContentEl.querySelector("#finalRestartBtn");
  restartButton?.addEventListener("click", async () => {
    restartButton.disabled = true;
    const error = infoContentEl.querySelector("#finalRestartError");
    error.hidden = true;
    const reply = await onRestart?.();
    if (!restartButton.isConnected || state.game?.phase !== "final") return;
    if (!reply?.ok) {
      error.textContent = reply?.error || "暂时无法重开，请稍后再试。";
      error.hidden = false;
      restartButton.disabled = false;
    }
  });
  infoContentEl.querySelector("#finalCloseBtn")?.addEventListener("click", closeInfoModal);
  infoContentEl.querySelector("#finalHomeBtn")?.addEventListener("click", () => {
    closeInfoModal();
    onReturnHome?.();
  });
}

export function openAuditResultModal(title, summary, checks = []) {
  const rows = checks.map((c) => `
    <tr>
      <td><strong style="color:${c.ok ? "var(--emerald-mid)" : "var(--crimson-mid)"}">${c.ok ? "通过" : "失败"}</strong></td>
      <td>${escapeHtml(c.text)}</td>
      <td style="color:var(--ink-muted);">${escapeHtml(c.detail || "")}</td>
    </tr>
  `).join("");
  showModal(
    title,
    `
      <p class="ledger-note"><strong>${escapeHtml(summary)}</strong></p>
      <table class="ledger-table">
        <thead><tr><th>状态</th><th>检查项</th><th>说明</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `,
    { type: "audit" },
  );
}
