import { escapeHtml, groupShopCards, state } from "./state.js";
import { LOT_NEIGHBORS } from "/shared/constants.js";

const rightDockEl = document.querySelector("#rightDock");
const dockScrimEl = document.querySelector("#dockScrim");
const dockToggleBtn = document.querySelector("#dockToggleButton");
const dockDrawerEl = document.querySelector("#dockDrawer");
const deedPopoverEl = document.querySelector("#deedPopover");
const shopPopoverEl = document.querySelector("#shopPopover");
const openFullDrawerBtn = document.querySelector("#openFullDrawerButton");
const railSelectedThumbEl = document.querySelector("#railSelectedThumb");
const railSelectedThumbImg = railSelectedThumbEl?.querySelector("img");
const railModeTagEl = document.querySelector("#railModeTag");
const railChipListEl = document.querySelector("#railChipList");
const dockStatusLineEl = document.querySelector("#dockStatusLine");
const shopCountBadgeEl = document.querySelector("#shopCountBadge");
const deedsGridEl = document.querySelector("#deedsGrid");
const shopsGridEl = document.querySelector("#shopsGrid");
const deedsPanelEl = document.querySelector("#deedsPanel");
const shopsPanelEl = document.querySelector("#shopsPanel");
const startTradeButton = document.querySelector("#startTradeButton");
const primaryActionButton = document.querySelector("#primaryActionButton");
const drawerTradeButton = document.querySelector("#drawerTradeButton");
const drawerPrimaryButton = document.querySelector("#drawerPrimaryButton");
const dragGhostEl = document.querySelector("#dragGhost");
const dragGhostImg = dragGhostEl?.querySelector("img");
const pandaBarEl = document.querySelector("#pandaBar");
const pandaToggleBtn = document.querySelector("#pandaTipToggle");
const pandaBubbleBtn = document.querySelector("#pandaTipBubble");
const pandaTipTextEl = document.querySelector("#pandaTipText");
const boardViewportEl = document.querySelector("#boardViewport");
const phaseWaitingPill = document.createElement("div");
phaseWaitingPill.id = "phaseWaitingPill";
phaseWaitingPill.setAttribute("role", "status");
phaseWaitingPill.hidden = true;

const waitingOverlayBlockers = [
  "#pandaTipToggle", "#pandaBar:not(.is-collapsed) .panda-tip",
  "#phaseBanner", ".board-celebrations", ".board-floating-pills",
  "#tradeMapPickBar", "#incomingTradePeekBar",
].join(", ");

let activeDrag = null;
let dragCallbacks = {};
let renderedRailKey = null;
let dockAssetsKey;
let onSummaryAction = null;
let pandaTipTimer = null;
let fullDrawerOpen = false;

function positionPhaseWaitingPill() {
  if (phaseWaitingPill.hidden) return;
  const viewport = boardViewportEl.getBoundingClientRect();
  const pill = phaseWaitingPill.getBoundingClientRect();
  const gap = 8;
  let top = viewport.top + gap;
  const blockers = [...boardViewportEl.querySelectorAll(waitingOverlayBlockers)]
    .filter((element) => !element.hidden && getComputedStyle(element).visibility === "visible")
    .map((element) => element.getBoundingClientRect())
    .filter((rect) => rect.height && rect.left < pill.right && rect.right > pill.left)
    .sort((a, b) => a.top - b.top);
  for (const rect of blockers) {
    if (top < rect.bottom + gap && top + pill.height + gap > rect.top) {
      top = rect.bottom + gap;
    }
  }
  phaseWaitingPill.style.top = `${top - viewport.top}px`;
  phaseWaitingPill.toggleAttribute("data-occluded", top + pill.height > viewport.bottom - gap);
}

function initPhaseWaitingPill() {
  boardViewportEl.append(phaseWaitingPill);
  const observer = new ResizeObserver(positionPhaseWaitingPill);
  observer.observe(boardViewportEl);
  observer.observe(pandaBarEl);
  observer.observe(phaseWaitingPill);
  new MutationObserver((records) => {
    if (records.some(({ target, addedNodes, removedNodes }) =>
      target === pandaBarEl || target.closest(waitingOverlayBlockers)
      || [...addedNodes, ...removedNodes].some((node) =>
        node instanceof Element && (node.matches(waitingOverlayBlockers) || node.querySelector(waitingOverlayBlockers))))) {
      positionPhaseWaitingPill();
    }
  }).observe(boardViewportEl, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["hidden", "class", "style"],
  });
}

function getPhaseWaitingStatus(game, players, total) {
  let label, ready, readyIds;
  if (game?.phase === "building-draft" && game.buildingConfirmed) {
    label = "已确认留地";
    ready = game.buildingReadyCount;
    readyIds = game.readyPlayerIds;
  } else if (game?.phase === "shop-draft" && game.shopPlacementConfirmed) {
    label = "已完成本年";
    ready = game.shopReadyCount;
    readyIds = game.shopReadyPlayerIds ?? game.readyPlayerIds;
  } else if (game?.phase === "income" && game.nextRoundConfirmed) {
    label = "已同意下一年";
    ready = game.nextRoundReadyCount;
    readyIds = game.nextRoundReadyPlayerIds ?? game.readyPlayerIds;
  } else {
    return "";
  }
  ready ??= readyIds?.length ?? 1;
  if (ready >= total) return "";
  const names = readyIds && players
    .filter(({ id }) => id !== state.playerId && !readyIds.includes(id))
    .map(({ name }) => name?.trim())
    .filter(Boolean)
    .join("、");
  return `${label}（${ready}/${total}）· 正在等待 ${names || "其他掌柜"}…`;
}

export function setPandaTipExpanded(expanded) {
  clearTimeout(pandaTipTimer);
  pandaBarEl.classList.toggle("is-collapsed", !expanded);
  pandaToggleBtn.setAttribute("aria-expanded", String(expanded));
  if (!expanded && document.activeElement === pandaBubbleBtn) pandaToggleBtn.focus();
  pandaBubbleBtn.inert = !expanded;
  if (expanded) pandaTipTimer = setTimeout(() => setPandaTipExpanded(false), 3500);
}

export function setDockExpanded(expanded, { drawer = false } = {}) {
  const phase = rightDockEl.dataset.phase;
  const open = Boolean(expanded) && phase !== "summary";
  state.dockExpanded = open;
  fullDrawerOpen = open && drawer && phase === "shop";
  const deedsOpen = open && phase === "draft";
  const shopsPopOpen = open && !fullDrawerOpen && phase === "shop";
  rightDockEl.dataset.expanded = String(open);
  rightDockEl.dataset.drawerOpen = String(fullDrawerOpen);
  if (phase === "summary") {
    dockToggleBtn.removeAttribute("aria-expanded");
    dockToggleBtn.removeAttribute("aria-controls");
  } else {
    dockToggleBtn.setAttribute("aria-expanded", String(open));
    dockToggleBtn.setAttribute(
      "aria-controls",
      phase === "draft" ? "deedPopover" : (fullDrawerOpen ? "dockDrawer" : "shopPopover"),
    );
  }
  deedPopoverEl.hidden = !deedsOpen;
  if (shopPopoverEl) shopPopoverEl.hidden = !shopsPopOpen;
  dockDrawerEl.setAttribute("aria-hidden", String(!fullDrawerOpen));
  dockDrawerEl.inert = !fullDrawerOpen;
  dockScrimEl.hidden = !fullDrawerOpen;
}

export function setActiveDockTab(tabName) {
  state.activeDockTab = tabName;
  document.querySelectorAll(".dock-tab").forEach((tab) => {
    tab.classList.toggle("is-active", tab.dataset.tab === tabName);
  });
  deedsPanelEl.classList.toggle("is-active", tabName === "deeds");
  shopsPanelEl.classList.toggle("is-active", tabName === "shops");
}

export function initDockInteractions(cbs = {}) {
  dragCallbacks = cbs;
  initPhaseWaitingPill();
  pandaToggleBtn.addEventListener("click", () => {
    setPandaTipExpanded(pandaBarEl.classList.contains("is-collapsed"));
  });
  pandaBubbleBtn.addEventListener("click", () => setPandaTipExpanded(false));

  let handleSwipe = null;
  let swipedHandle = false;
  dockToggleBtn?.addEventListener("click", (e) => {
    if (rightDockEl.dataset.phase === "summary") {
      onSummaryAction?.();
      return;
    }
    if (swipedHandle && e.detail) return;
    setDockExpanded(!state.dockExpanded);
  });
  dockToggleBtn?.addEventListener("pointerdown", (e) => {
    swipedHandle = false;
    if (rightDockEl.dataset.phase !== "shop") return;
    if (!e.isPrimary || e.button !== 0) return;
    dockToggleBtn.setPointerCapture(e.pointerId);
    handleSwipe = { y: e.clientY, pointerId: e.pointerId };
  });
  dockToggleBtn?.addEventListener("pointerup", (e) => {
    if (handleSwipe?.pointerId !== e.pointerId) return;
    const dy = e.clientY - handleSwipe.y;
    handleSwipe = null;
    if (state.dockExpanded ? dy > 12 : dy < -12) {
      swipedHandle = true;
      setDockExpanded(!state.dockExpanded);
    }
  });
  dockToggleBtn?.addEventListener("pointercancel", () => { handleSwipe = null; });
  openFullDrawerBtn?.addEventListener("click", () => setDockExpanded(true, { drawer: true }));
  dockScrimEl?.addEventListener("click", () => setDockExpanded(false));
  document.querySelector("#closeDockDrawerButton").addEventListener("click", () => {
    setDockExpanded(false);
    dockToggleBtn.focus();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!deedPopoverEl.hidden && !e.target.closest("#deedPopover, #dockToggleButton")) {
      setDockExpanded(false);
    }
    if (shopPopoverEl && !shopPopoverEl.hidden && !e.target.closest("#shopPopover, #dockToggleButton")) {
      setDockExpanded(false);
    }
  });

  const startShopDrag = (e) => {
    if (!e.isPrimary || e.button !== 0 || activeDrag) return;
    if (state.game?.phase !== "shop-draft" || state.game?.shopPlacementConfirmed) return;
    const target = e.target.closest("[data-drag-shop]");
    if (!target) return;
    const shopId = target.dataset.dragShop;
    const imgSrc = target.dataset.dragImg || "";
    activeDrag = {
      pointerId: e.pointerId,
      shopId,
      imgSrc,
      startX: e.clientX,
      startY: e.clientY,
      dragging: false,
      aborted: false,
      fromStrip: Boolean(target.closest("#railChipList")),
    };
  };

  railChipListEl?.addEventListener("pointerdown", startShopDrag);
  shopsGridEl?.addEventListener("pointerdown", startShopDrag);

  window.addEventListener("pointermove", (e) => {
    if (activeDrag?.pointerId !== e.pointerId || activeDrag.aborted) return;
    const dx = e.clientX - activeDrag.startX;
    const dy = e.clientY - activeDrag.startY;
    if (!activeDrag.dragging) {
      // On horizontal card strip, let left/right swipe scroll chips naturally; dragging UP starts shop placement!
      if (activeDrag.fromStrip && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        activeDrag.aborted = true;
        return;
      }
      const triggerDrag = activeDrag.fromStrip
        ? (dy < -10 && Math.abs(dy) >= Math.abs(dx))
        : (Math.hypot(dx, dy) > 8);
      if (triggerDrag) {
        activeDrag.dragging = true;
        // Selection rebuilds the chips, so retain the gesture on the dock.
        rightDockEl.setPointerCapture(e.pointerId);
        if (state.dockExpanded) setDockExpanded(false);
        dragCallbacks.onSelectShop?.(activeDrag.shopId, true);
        if (dragGhostEl && dragGhostImg) {
          dragGhostImg.src = activeDrag.imgSrc;
          dragGhostEl.hidden = false;
        }
      }
    }
    if (activeDrag.dragging) {
      if (dragGhostEl) {
        dragGhostEl.style.left = `${e.clientX}px`;
        dragGhostEl.style.top = `${e.clientY}px`;
      }
      dragCallbacks.onDragPreview?.(e.clientX, e.clientY, activeDrag.shopId);
    }
  });

  const endShopDrag = (e) => {
    if (activeDrag?.pointerId !== e.pointerId) return;
    const d = activeDrag;
    activeDrag = null;
    if (dragGhostEl) dragGhostEl.hidden = true;
    if (d.dragging && e.type === "pointerup") {
      dragCallbacks.onDragDrop?.(e.clientX, e.clientY, d.shopId);
    } else {
      dragCallbacks.onDragCancel?.();
    }
  };

  window.addEventListener("pointerup", endShopDrag);
  window.addEventListener("pointercancel", endShopDrag);
}

export function renderDock({
  onToggleDeed,
  onLocateLot,
  onSelectShop,
  onOpenIncomeLedger,
  onOpenFinalModal,
}) {
  const game = state.game;
  const players = state.room?.players || [];
  const totalPlayers = players.length || 3;
  const waitingStatus = getPhaseWaitingStatus(game, players, totalPlayers);
  if (phaseWaitingPill.textContent !== waitingStatus) phaseWaitingPill.textContent = waitingStatus;
  phaseWaitingPill.hidden = !waitingStatus;
  if (!game) return;

  const shopCards = game.shopCards || [];
  const groupedShops = groupShopCards(shopCards);
  shopCountBadgeEl.textContent = String(shopCards.length);
  setActiveDockTab(state.activeDockTab);

  if (state.selectedShopId && !groupedShops.some((g) => g.id === state.selectedShopId)) {
    state.selectedShopId = null;
  }
  const phase = game.phase === "building-draft" ? "draft"
    : game.phase === "income" || game.phase === "final" ? "summary" : "shop";
  const phaseChanged = phase !== rightDockEl.dataset.phase;
  if (phaseChanged) {
    rightDockEl.dataset.phase = phase;
    setDockExpanded(false);
  }
  onSummaryAction = game.phase === "final" ? onOpenFinalModal : onOpenIncomeLedger;
  railChipListEl.hidden = false;

  const railKey = `${state.room?.code}:${game.round}:${game.phase}`;
  const samePhase = renderedRailKey === railKey;
  const railScroll = samePhase ? railChipListEl.scrollLeft : 0;
  renderedRailKey = railKey;
  // Auto-open compact translucent shop popover once when entering shop-draft with shops, then auto-hide upon pick/drag!
  if (!samePhase && game.phase === "shop-draft" && shopCards.length > 0 && !game.shopPlacementConfirmed) {
    setDockExpanded(true);
  }
  let tip = "欢迎来到唐人街，开始经营吧！";
  if (game.phase === "building-draft") {
    tip = game.buildingConfirmed
      ? "选地已锁定，等其他掌柜选好就发商铺哦～"
      : `第 ${game.round} 年开始啦！点地图或下方地契，保留 ${game.buildingKeepCount || 4} 块地吧！`;
  } else if (game.phase === "building-reveal") {
    tip = "选地完成啦，马上发放商铺！";
  } else if (game.phase === "shop-draft") {
    const selected = groupedShops.find((g) => g.id === state.selectedShopId);
    tip = game.shopPlacementConfirmed ? "本年开店已完成，等全员确认就会自动年结分红！"
      : selected ? `已选「${selected.name}」（最多${selected.size}连满级），点或拖到你名下的空地就能开店！`
        : "把商铺放到你的地块上，不同行业满级上限为 3~6 连哦！";
  } else if (game.phase === "income") {
    tip = `第 ${game.round} 年分红到账啦！点右侧确认进入下一年吧！`;
  } else if (game.phase === "final") {
    tip = "六年经营结束啦，快来看看唐人街首富榜！";
  }
  if (!samePhase || pandaTipTextEl.textContent !== tip) {
    pandaTipTextEl.textContent = tip;
    setPandaTipExpanded(true);
  }

  const nextAssetsKey = JSON.stringify([
    railKey, state.playerId, game.buildingCards, game.buildingConfirmed, game.buildingKeepCount,
    game.keptBuildingIds, [...state.selectedDeedKeeps], state.selectedShopId,
    game.shopPlacementConfirmed, shopCards.map(({ id }) => id),
    (game.ownLotIds || []).map((id) => [id, game.placedShops?.[id]?.name]),
  ]);
  if (nextAssetsKey !== dockAssetsKey) {
    dockAssetsKey = nextAssetsKey;
    const focusedButton = document.activeElement;
    const focusedDeed = focusedButton?.dataset.deed;
    const focusedShop = railChipListEl.contains(focusedButton) ? focusedButton.dataset.dragShop : null;
    deedPopoverEl.replaceChildren();
    railChipListEl.replaceChildren();
    if (phase === "draft") {
      dockToggleBtn.classList.remove("is-armed");
      if (railSelectedThumbEl) railSelectedThumbEl.hidden = true;
      const keptSet = game.buildingConfirmed
        ? new Set(game.keptBuildingIds || [])
        : state.selectedDeedKeeps;
      railModeTagEl.textContent = `地契 ${keptSet.size}/${game.buildingKeepCount || 4}`;
      dockToggleBtn.removeAttribute("aria-label");
      for (const lotId of game.buildingCards || []) {
        const selected = keptSet.has(Number(lotId));
        const neighbors = LOT_NEIGHBORS.get(Number(lotId)) || [];
        const adjOwn = !game.buildingConfirmed && neighbors.some((id) => (game.ownLotIds || []).includes(id));
        const adjKept = !game.buildingConfirmed && neighbors.some((id) => id !== Number(lotId) && keptSet.has(id));
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = `deed-chip${selected ? " is-selected" : ""}${adjOwn || adjKept ? " is-adjacent" : ""}`;
        if (adjOwn || adjKept) chip.title = adjOwn ? "邻接已有地块 · 易凑连片" : "与已选地相连 · 易凑连片";
        chip.dataset.deed = lotId;
        chip.disabled = Boolean(game.buildingConfirmed);
        chip.textContent = lotId;
        chip.setAttribute("aria-label", `${lotId} 号地契`);
        chip.setAttribute("aria-pressed", String(selected));
        chip.addEventListener("click", () => {
          onToggleDeed(Number(lotId));
          onLocateLot(Number(lotId));
        });
        deedPopoverEl.appendChild(chip);
        if (chip.dataset.deed === focusedDeed) chip.focus({ preventScroll: true });
      }
    } else if (phase === "summary") {
      dockToggleBtn.classList.remove("is-armed");
      if (railSelectedThumbEl) railSelectedThumbEl.hidden = true;
      railModeTagEl.textContent = game.phase === "final" ? "首富榜" : "看明细";
      dockToggleBtn.removeAttribute("aria-label");
    } else {
      const armedShop = groupedShops.find((g) => g.id === state.selectedShopId) || null;
      dockToggleBtn.classList.toggle("is-armed", Boolean(armedShop));
      if (armedShop && railSelectedThumbEl && railSelectedThumbImg) {
        railSelectedThumbImg.src = armedShop.image;
        railSelectedThumbEl.hidden = false;
        railModeTagEl.textContent = `${armedShop.name}·满${armedShop.size}${armedShop.count > 1 ? `×${armedShop.count}` : ""}`;
      } else {
        if (railSelectedThumbEl) railSelectedThumbEl.hidden = true;
        railModeTagEl.textContent = `商铺 ${shopCards.length}`;
      }
      dockToggleBtn.setAttribute("aria-label", `展开或收起商铺，共 ${shopCards.length} 张`);
      for (const shop of groupedShops) {
        const isSelected = state.selectedShopId === shop.id;
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = `rail-chip${isSelected ? " is-selected" : ""}`;
        chip.disabled = game.phase !== "shop-draft" || Boolean(game.shopPlacementConfirmed);
        chip.dataset.dragShop = shop.id;
        chip.dataset.dragImg = shop.image;
        chip.title = `${shop.name}（最多${shop.size}连满级 · 点击或拖拽到空地）`;
        chip.setAttribute("aria-pressed", String(isSelected));
        chip.innerHTML = `
          <span class="rail-chip-art">
            <img src="${shop.image}" alt="" draggable="false" />
            <span class="rail-chip-cap" data-tier="${shop.size}" aria-label="最多${shop.size}连满级">满${shop.size}</span>
            ${shop.count > 1 ? `<span class="rail-chip-qty">×${shop.count}</span>` : ""}
          </span>
          <span class="rail-chip-title">${escapeHtml(shop.name)}</span>
        `;
        chip.addEventListener("click", () => {
          onSelectShop(shop.id);
          // Auto-tuck translucent shop popover right after selecting so 100% of the map is unobstructed!
          if (state.selectedShopId === shop.id) setDockExpanded(false);
        });
        railChipListEl.appendChild(chip);
        if (shop.id === focusedShop) chip.focus({ preventScroll: true });
      }
      if (!groupedShops.length) {
        const emptyTip = document.createElement("span");
        emptyTip.className = "rail-empty";
        emptyTip.textContent = game.phase === "building-reveal" ? "正在发放商铺" : "暂无待摆商铺";
        railChipListEl.appendChild(emptyTip);
      }
      railChipListEl.scrollLeft = railScroll;
    }

    // The shop drawer also gives access to all owned lots.
    deedsGridEl.replaceChildren();
    if (phase === "shop") {
      const owned = game.ownLotIds || [];
      if (!owned.length) {
        deedsGridEl.innerHTML = '<div class="dock-empty">暂未拥有地块</div>';
      }
      for (const lotId of owned) {
        const shop = game.placedShops?.[lotId];
        const card = document.createElement("button");
        card.type = "button";
        card.className = "deed-card";
        card.innerHTML = `
          <span class="deed-number">${lotId}</span>
          <span class="deed-flag">${shop ? escapeHtml(shop.name) : "空地可开店"}</span>
        `;
        card.addEventListener("click", () => {
          onLocateLot(Number(lotId));
          setDockExpanded(false);
        });
        deedsGridEl.appendChild(card);
      }
    }

    // Shop cards in the expanded drawer.
    shopsGridEl.innerHTML = "";
    if (!groupedShops.length) {
      const emptyMsg = game.phase === "building-draft"
        ? "选地完成后将发放本年商铺牌"
        : "当前手上没有待摆放的商铺牌";
      shopsGridEl.innerHTML = `<div class="dock-empty">${emptyMsg}</div>`;
    } else {
      groupedShops.forEach((shop) => {
        const isSelected = state.selectedShopId === shop.id;
        const card = document.createElement("button");
        card.type = "button";
        card.className = `shop-card${isSelected ? " is-selected" : ""}`;
        card.disabled = game.phase !== "shop-draft" || Boolean(game.shopPlacementConfirmed);
        card.dataset.dragShop = shop.id;
        card.dataset.dragImg = shop.image;
        card.innerHTML = `
          <span class="shop-card-name">${escapeHtml(shop.name)}</span>
          <span class="shop-card-art">
            <img src="${shop.image}" alt="${escapeHtml(shop.name)}" draggable="false" />
          </span>
          <span class="shop-card-meta">
            <span>最多${shop.size}连满级</span>
            <span>${isSelected ? "点地图开店" : "点选"}</span>
          </span>
          <span class="shop-card-cap" data-tier="${shop.size}">满${shop.size}</span>
          ${shop.count > 1 ? `<span class="shop-card-qty">×${shop.count}</span>` : ""}
        `;
        card.addEventListener("click", () => {
          onSelectShop(shop.id);
          setDockExpanded(false);
        });
        shopsGridEl.appendChild(card);
      });
    }
  }

  // Keep the quick actions and drawer actions in sync.
  const tradeDisabled = ["income", "final"].includes(game.phase);
  startTradeButton.hidden = tradeDisabled;
  startTradeButton.disabled = tradeDisabled;
  drawerTradeButton.disabled = tradeDisabled;

  let shortLabel = "确认";
  let longLabel = "确认";
  let primaryDisabled = false;
  let primaryVariant = "btn-mint";

  if (game.phase === "building-draft") {
    const keepNeed = game.buildingKeepCount || 4;
    const picked = game.buildingConfirmed ? keepNeed : state.selectedDeedKeeps.size;
    dockStatusLineEl.textContent = game.buildingConfirmed
      ? waitingStatus || `已确认留地（${game.buildingReadyCount}/${totalPlayers}）`
      : `本年请保留 ${picked}/${keepNeed} 块地（点地图或卡片）`;
    shortLabel = game.buildingConfirmed ? `${game.buildingReadyCount}/${totalPlayers}` : "确认保留";
    longLabel = game.buildingConfirmed ? `等待他人 ${game.buildingReadyCount}/${totalPlayers}` : `确认保留 ${picked}/${keepNeed}`;
    primaryDisabled = Boolean(game.buildingConfirmed) || picked !== keepNeed;
    primaryVariant = "btn-gold";
  } else if (game.phase === "building-reveal") {
    dockStatusLineEl.textContent = "全员选地完成，正在发放本年商铺...";
    shortLabel = "发铺中";
    longLabel = "发商铺中...";
    primaryDisabled = true;
  } else if (game.phase === "shop-draft") {
    if (game.shopPlacementConfirmed) {
      dockStatusLineEl.textContent = waitingStatus || `已确认完成（${game.shopReadyCount}/${totalPlayers}）`;
      shortLabel = `取消 (${game.shopReadyCount}/${totalPlayers})`;
      longLabel = `取消确认 · 等待全员 (${game.shopReadyCount}/${totalPlayers})`;
      primaryDisabled = false;
      primaryVariant = "btn-cream";
    } else if (state.selectedShopId) {
      const sel = groupedShops.find((g) => g.id === state.selectedShopId);
      dockStatusLineEl.textContent = `已选「${sel?.name || "商铺"}」（最多${sel?.size || 3}连满级）· 点或拖到发光空地开店`;
      shortLabel = "完成本年";
      longLabel = "完成本年开店";
    } else {
      dockStatusLineEl.textContent = `手牌 ${shopCards.length} 张 · 可自由交易或点商铺开店`;
      shortLabel = "完成本年";
      longLabel = "完成本年开店";
    }
  } else if (game.phase === "income") {
    dockStatusLineEl.textContent = game.nextRoundConfirmed
      ? waitingStatus || `已同意进入下一年（${game.nextRoundReadyCount}/${totalPlayers}）`
      : `第 ${game.round} 年已自动结算，需全体同意进入下一年`;
    shortLabel = game.nextRoundConfirmed
      ? `取消 (${game.nextRoundReadyCount}/${totalPlayers})`
      : (game.round >= 6 ? "查看排名" : "进入下一年");
    longLabel = game.nextRoundConfirmed
      ? `取消确认 (${game.nextRoundReadyCount}/${totalPlayers})`
      : (game.round >= 6 ? "同意查看排名" : `同意进第 ${game.round + 1} 年`);
    primaryDisabled = false;
    primaryVariant = game.nextRoundConfirmed ? "btn-cream" : "btn-coral";
  } else if (game.phase === "final") {
    dockStatusLineEl.textContent = "6 年经营全部结束！";
    shortLabel = "查看排名";
    longLabel = "查看最终排名";
    primaryVariant = "btn-gold";
  }

  primaryActionButton.className = `btn ${primaryVariant} rail-btn`;
  primaryActionButton.textContent = shortLabel;
  primaryActionButton.disabled = primaryDisabled;

  drawerPrimaryButton.className = `btn ${primaryVariant} drawer-btn`;
  drawerPrimaryButton.textContent = longLabel;
  drawerPrimaryButton.disabled = primaryDisabled;
}
