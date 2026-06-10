import { COMMON_REMINDERS, SHIFTS, TASKS } from "./tasks.js";

const SELECTED_SHIFT_KEY = "security-check:selectedShift";
const STATE_PREFIX = "security-check:state";
const NOTIFIED_PREFIX = "security-check:notified";
const REMINDER_LEAD_MS = 2 * 60 * 1000;
const DUE_GRACE_MS = 90 * 1000;
const OVERDUE_AFTER_MS = 10 * 60 * 1000;

const state = {
  selectedShift: localStorage.getItem(SELECTED_SHIFT_KEY),
  dateKey: null,
  taskState: {},
  notifiedState: {},
  modalTaskId: null,
  promptedThisSession: new Set(),
};

const els = {
  shiftScreen: document.querySelector("#shift-screen"),
  appScreen: document.querySelector("#app-screen"),
  shiftOptions: document.querySelector("#shift-options"),
  shiftTitle: document.querySelector("#shift-title"),
  shiftRange: document.querySelector("#shift-range"),
  switchShift: document.querySelector("#switch-shift"),
  resetState: document.querySelector("#reset-state"),
  notificationCopy: document.querySelector("#notification-copy"),
  currentTask: document.querySelector("#current-task"),
  nextTask: document.querySelector("#next-task"),
  timeline: document.querySelector("#timeline"),
  completionCount: document.querySelector("#completion-count"),
  commonReminders: document.querySelector("#common-reminders"),
  modalBackdrop: document.querySelector("#modal-backdrop"),
  modalTitle: document.querySelector("#modal-title"),
  modalQuestion: document.querySelector("#modal-question"),
  modalYes: document.querySelector("#modal-yes"),
  modalNo: document.querySelector("#modal-no"),
  modalClose: document.querySelector("#modal-close"),
};

function pad(value) {
  return String(value).padStart(2, "0");
}

function formatDateKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function getShiftDateKey(shiftId, now = new Date()) {
  if (shiftId === "night" && now.getHours() < 12) {
    return formatDateKey(addDays(now, -1));
  }
  return formatDateKey(now);
}

function storageKey(prefix) {
  return `${prefix}:${state.dateKey}:${state.selectedShift}`;
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveTaskState() {
  localStorage.setItem(storageKey(STATE_PREFIX), JSON.stringify(state.taskState));
}

function saveNotifiedState() {
  localStorage.setItem(storageKey(NOTIFIED_PREFIX), JSON.stringify(state.notifiedState));
}

function getShiftTasks() {
  const baseDate = new Date(`${state.dateKey}T00:00:00`);
  return TASKS
    .filter((task) => task.shift === state.selectedShift)
    .map((task) => {
      const [hours, minutes] = task.time.split(":").map(Number);
      const dueAt = addDays(baseDate, task.dayOffset);
      dueAt.setHours(hours, minutes, 0, 0);
      return { ...task, dueAt };
    })
    .sort((a, b) => a.dueAt - b.dueAt);
}

function getTaskRecord(taskId) {
  if (!state.taskState[taskId]) {
    state.taskState[taskId] = { done: false, branch: null };
  }
  return state.taskState[taskId];
}

function getStatus(task, now = new Date()) {
  const record = getTaskRecord(task.id);
  if (record.done) return "complete";
  const delta = now - task.dueAt;
  if (delta >= OVERDUE_AFTER_MS) return "overdue";
  if (delta >= 0) return "due";
  return "upcoming";
}

function statusLabel(status) {
  return {
    complete: "完成",
    upcoming: "未到",
    due: "時間到",
    overdue: "逾時",
  }[status];
}

function displayTime(task) {
  return task.dayOffset > 0 ? `${task.time} +1` : task.time;
}

function requestNotificationsAfterShiftSelect() {
  if (!("Notification" in window)) return;
  if (Notification.permission === "default") {
    Notification.requestPermission().finally(render);
  }
}

function showNotification(task, kind) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;

  const title = kind === "early" ? `2 分鐘後：${task.title}` : `時間到：${task.title}`;
  const notification = new Notification(title, {
    body: `${task.time} ${task.post ? `哨位 ${task.post} - ` : ""}點擊回到任務`,
    icon: "icon.png",
    tag: `${task.id}:${kind}`,
  });

  notification.onclick = () => {
    window.focus();
    document.querySelector(`[data-task-id="${task.id}"]`)?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  };
}

function checkReminders() {
  if (!state.selectedShift) return;
  const now = new Date();
  for (const task of getShiftTasks()) {
    const earlyKey = `${task.id}:early`;
    const dueKey = `${task.id}:due`;
    const untilDue = task.dueAt - now;
    const sinceDue = now - task.dueAt;

    if (untilDue <= REMINDER_LEAD_MS && untilDue > 0 && !state.notifiedState[earlyKey]) {
      state.notifiedState[earlyKey] = new Date().toISOString();
      saveNotifiedState();
      showNotification(task, "early");
    }

    if (sinceDue >= 0 && sinceDue <= DUE_GRACE_MS && !state.notifiedState[dueKey]) {
      state.notifiedState[dueKey] = new Date().toISOString();
      saveNotifiedState();
      showNotification(task, "due");
    }
  }
}

function maybeOpenDueConditional() {
  if (state.modalTaskId) return;
  const task = getShiftTasks().find((candidate) => {
    const record = getTaskRecord(candidate.id);
    const status = getStatus(candidate);
    return (
      candidate.type === "conditional" &&
      !record.done &&
      !record.branch &&
      !state.promptedThisSession.has(candidate.id) &&
      (status === "due" || status === "overdue")
    );
  });

  if (task) {
    state.promptedThisSession.add(task.id);
    openModal(task.id);
  }
}

function selectShift(shiftId) {
  state.selectedShift = shiftId;
  state.dateKey = getShiftDateKey(shiftId);
  localStorage.setItem(SELECTED_SHIFT_KEY, shiftId);
  state.taskState = loadJson(storageKey(STATE_PREFIX), {});
  state.notifiedState = loadJson(storageKey(NOTIFIED_PREFIX), {});
  requestNotificationsAfterShiftSelect();
  render();
  checkReminders();
}

function switchToSelector() {
  state.selectedShift = null;
  localStorage.removeItem(SELECTED_SHIFT_KEY);
  state.taskState = {};
  state.notifiedState = {};
  render();
}

function resetCurrentState() {
  if (!state.selectedShift) return;
  localStorage.removeItem(storageKey(STATE_PREFIX));
  localStorage.removeItem(storageKey(NOTIFIED_PREFIX));
  state.taskState = {};
  state.notifiedState = {};
  render();
}

function toggleTask(taskId) {
  const record = getTaskRecord(taskId);
  record.done = !record.done;
  saveTaskState();
  render();
}

function answerConditional(branch) {
  const taskId = state.modalTaskId;
  if (!taskId) return;
  getTaskRecord(taskId).branch = branch;
  saveTaskState();
  closeModal();
  render();
}

function openModal(taskId) {
  const task = getShiftTasks().find((candidate) => candidate.id === taskId);
  if (!task || task.type !== "conditional") return;
  state.modalTaskId = taskId;
  els.modalTitle.textContent = `${task.time} ${task.title}`;
  els.modalQuestion.textContent = task.question;
  els.modalBackdrop.classList.remove("hidden");
}

function closeModal() {
  state.modalTaskId = null;
  els.modalBackdrop.classList.add("hidden");
}

function renderShiftOptions() {
  els.shiftOptions.innerHTML = Object.values(SHIFTS)
    .map(
      (shift) => `
        <button class="shift-button" type="button" data-shift="${shift.id}">
          <span>${shift.label}</span>
          <strong>${shift.range}</strong>
        </button>
      `,
    )
    .join("");
}

function renderTaskSummary(container, task, emptyText) {
  if (!task) {
    container.innerHTML = `<p class="empty">${emptyText}</p>`;
    return;
  }
  const status = getStatus(task);
  const record = getTaskRecord(task.id);
  container.innerHTML = `
    <button class="summary-card ${status}" type="button" data-jump-task="${task.id}">
      <span class="summary-time">${displayTime(task)}${task.post ? ` / ${task.post}` : ""}</span>
      <strong>${task.title}</strong>
      <span>${record.done ? "已完成" : statusLabel(status)}</span>
    </button>
  `;
}

function renderTaskCard(task) {
  const record = getTaskRecord(task.id);
  const status = getStatus(task);
  const branchSteps = task.type === "conditional" && record.branch ? task.branches[record.branch] : [];
  const conditionalAction = task.type === "conditional"
    ? `<button class="secondary-button small" type="button" data-open-conditional="${task.id}">
        ${record.branch ? "修改問答" : "回答條件"}
      </button>`
    : "";
  const branchBlock = branchSteps.length
    ? `
      <div class="branch-steps">
        <p>${record.branch === "yes" ? "回答：是" : "回答：否"}</p>
        <ul>${branchSteps.map((step) => `<li>${step}</li>`).join("")}</ul>
      </div>
    `
    : "";

  return `
    <article class="task-card ${status}" data-task-id="${task.id}">
      <div class="task-main">
        <button class="check-button" type="button" data-toggle-task="${task.id}" aria-label="切換完成狀態">
          ${record.done ? "✓" : ""}
        </button>
        <div class="task-content">
          <div class="task-meta">
            <span>${displayTime(task)}</span>
            ${task.post ? `<span>哨位 ${task.post}</span>` : ""}
            <span>${statusLabel(status)}</span>
          </div>
          <h3>${task.title}</h3>
          <ul>${task.steps.map((step) => `<li>${step}</li>`).join("")}</ul>
          ${branchBlock}
          <div class="task-actions">${conditionalAction}</div>
        </div>
      </div>
    </article>
  `;
}

function renderCommonReminders() {
  els.commonReminders.innerHTML = COMMON_REMINDERS
    .map(
      (item) => `
        <article class="reminder">
          <strong>${item.title}</strong>
          <p>${item.detail}</p>
        </article>
      `,
    )
    .join("");
}

function renderApp() {
  const shift = SHIFTS[state.selectedShift];
  const tasks = getShiftTasks();
  const now = new Date();
  const incomplete = tasks.filter((task) => !getTaskRecord(task.id).done);
  const current =
    incomplete.find((task) => ["due", "overdue"].includes(getStatus(task, now))) ||
    incomplete.find((task) => task.dueAt >= now) ||
    incomplete.at(-1);
  const next = incomplete.find((task) => task.dueAt > now && task.id !== current?.id);
  const doneCount = tasks.filter((task) => getTaskRecord(task.id).done).length;

  els.shiftTitle.textContent = shift.label;
  els.shiftRange.textContent = `${shift.range} / ${state.dateKey}`;
  els.notificationCopy.textContent = notificationCopy();
  els.completionCount.textContent = `${doneCount}/${tasks.length} 完成`;
  renderTaskSummary(els.currentTask, current, "目前沒有待處理任務。");
  renderTaskSummary(els.nextTask, next, "沒有下一項未完成任務。");
  els.timeline.innerHTML = tasks.map(renderTaskCard).join("");
  renderCommonReminders();
  maybeOpenDueConditional();
}

function notificationCopy() {
  if (!("Notification" in window)) {
    return "此瀏覽器不支援 Web Notifications；畫面仍會高亮提醒。";
  }
  if (Notification.permission === "granted") {
    return "App 開啟時每 30 秒檢查提醒；關閉 App 後不保證準時通知。";
  }
  if (Notification.permission === "denied") {
    return "通知權限已被封鎖；請依畫面高亮提醒，或到瀏覽器設定重新開啟。";
  }
  return "選班後才會請求通知權限；提醒只在 App 開啟時運作。";
}

function render() {
  renderShiftOptions();
  if (!state.selectedShift) {
    els.shiftScreen.classList.remove("hidden");
    els.appScreen.classList.add("hidden");
    return;
  }

  state.dateKey = getShiftDateKey(state.selectedShift);
  state.taskState = loadJson(storageKey(STATE_PREFIX), state.taskState);
  state.notifiedState = loadJson(storageKey(NOTIFIED_PREFIX), state.notifiedState);
  els.shiftScreen.classList.add("hidden");
  els.appScreen.classList.remove("hidden");
  renderApp();
}

function handleClick(event) {
  const shiftButton = event.target.closest("[data-shift]");
  if (shiftButton) {
    selectShift(shiftButton.dataset.shift);
    return;
  }

  const toggleButton = event.target.closest("[data-toggle-task]");
  if (toggleButton) {
    toggleTask(toggleButton.dataset.toggleTask);
    return;
  }

  const conditionalButton = event.target.closest("[data-open-conditional]");
  if (conditionalButton) {
    openModal(conditionalButton.dataset.openConditional);
    return;
  }

  const jumpButton = event.target.closest("[data-jump-task]");
  if (jumpButton) {
    document.querySelector(`[data-task-id="${jumpButton.dataset.jumpTask}"]`)?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("sw.js");
  } catch (error) {
    console.warn("Service worker registration failed", error);
  }
}

els.shiftOptions.addEventListener("click", handleClick);
els.timeline.addEventListener("click", handleClick);
els.currentTask.addEventListener("click", handleClick);
els.nextTask.addEventListener("click", handleClick);
els.switchShift.addEventListener("click", switchToSelector);
els.resetState.addEventListener("click", resetCurrentState);
els.modalYes.addEventListener("click", () => answerConditional("yes"));
els.modalNo.addEventListener("click", () => answerConditional("no"));
els.modalClose.addEventListener("click", closeModal);
els.modalBackdrop.addEventListener("click", (event) => {
  if (event.target === els.modalBackdrop) closeModal();
});

if (state.selectedShift) {
  state.dateKey = getShiftDateKey(state.selectedShift);
  state.taskState = loadJson(storageKey(STATE_PREFIX), {});
  state.notifiedState = loadJson(storageKey(NOTIFIED_PREFIX), {});
}

render();
registerServiceWorker();
setInterval(() => {
  checkReminders();
  render();
}, 30 * 1000);
