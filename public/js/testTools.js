import { emitAck } from "./network.js";
import { isTestMode, state } from "./state.js";

const testToolsEl = document.querySelector("#testTools");
const testToggleEl = document.querySelector("#testToggle");
const testPanelEl = document.querySelector("#testPanel");
const closeTestPanelEl = document.querySelector("#closeTestPanel");
const testStatusEl = document.querySelector("#testStatus");

export function initTestTools({ onStateUpdate, onAuditReport }) {
  if (!isTestMode) {
    testToolsEl.hidden = true;
    return;
  }

  testToolsEl.hidden = false;
  testToggleEl.addEventListener("click", () => {
    const open = testPanelEl.classList.toggle("is-open");
    testPanelEl.setAttribute("aria-hidden", String(!open));
  });
  closeTestPanelEl?.addEventListener("click", () => {
    testPanelEl.classList.remove("is-open");
    testPanelEl.setAttribute("aria-hidden", "true");
  });

  testPanelEl.querySelectorAll("[data-test-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!state.room?.code) {
        testStatusEl.textContent = "请先创建房间后再使用测试指令。";
        return;
      }
      const action = btn.dataset.testAction;
      const payload = btn.dataset.round ? { round: Number(btn.dataset.round) } : {};
      testStatusEl.textContent = `正在执行 ${btn.textContent}...`;

      const reply = await emitAck("debugAction", {
        code: state.room.code,
        action,
        payload,
      });

      if (!reply?.ok) {
        testStatusEl.textContent = reply?.error || "测试指令执行失败。";
        return;
      }

      if (reply.audit) {
        testStatusEl.textContent = reply.audit.summary;
        onAuditReport?.("当前房间规则自检", reply.audit.summary, reply.audit.checks);
      } else if (reply.fullAudit) {
        testStatusEl.textContent = reply.fullAudit.summary;
        const flatChecks = reply.fullAudit.reports.flatMap((rep) =>
          rep.checks.map((c) => ({ ...c, text: `[${rep.playerCount}人局] ${c.text}` })),
        );
        onAuditReport?.("3/4人局全流程模拟自检", reply.fullAudit.summary, flatChecks);
      } else {
        testStatusEl.textContent = `已执行：${btn.textContent}`;
      }

      if (reply.room) {
        onStateUpdate?.({ room: reply.room, game: reply.game });
      }
    });
  });
}
