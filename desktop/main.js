/* فارس لا يهاب التجربة — ويدجت الديسكتوب
   نافذة صغيرة دايماً فوق كل البرامج، من غير أي شريط بتاع كروم. */

const { app, BrowserWindow, ipcMain, Notification, Tray, Menu, nativeImage, screen } = require("electron");
const path = require("path");
const fs = require("fs");

app.setAppUserModelId("com.algzawy.fareswidget");

const USER_DIR = app.getPath("userData");
const STATE_FILE = path.join(USER_DIR, "state.json");

const TRAY_PNG = "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAB/UlEQVR4nO2bO1bDMBBFHxz2BBU99LSsgT41PWugpSc9VVgVVMqx5ZGsz4xGI+uVBDlzr0eKlRMBM8fOTc3g38/nP65CanP/+l3Ekj2oJ+hQcmQk/yMF/vL2kzpcPF8fj5u/pYhIErCE7wk6lKWMPQnRF62B+0kRcRsabB0eWNcdWruCAqiLWMxe/aQAZ8s6vIvjoLpgI2A0eJeQhN0pMHpWAka9+y5UF8wO0C5AO1cBo7e/iz8NZgdoF6CdKUC7gJpczqfqa5gV4OBrJZgU4ENfzqdiEeYExEBLJJgTEMvD03v2GFMCYne4BB4wJEACHjAigOPjLpTuBezB19x9oHMB0vBA5wJi4YAHOhYgtej56VJAK3iAUQDXSi254lNhEcC1MWmx6PmpFkBtTDiu40cCHqgUECqau42l4IFKAbHCciS0XPT8VE+BWgma8ADTIlgqofWKT4XtYzBXgtai54f1QShVQi/wgMCTYO2a0BIeEHoULpXQGh4Q3AvkwmjAA8KbIS2onIjvBlMkaIpqsh2OAWp3SbPvAyhQbXgAuGv5Zj0A++nyG6GWuQpwv6WlfnU9Uhyf450doF2AdlYCRp8GfvsDswO2AkbtAuruA4EOGE1CCB5ImALWJezVHxSwtGVVQsqZoXlqLPWihz43uMxhT45S6UlG6dnhw+cfqTTrYthG4AQAAAAASUVORK5CYII=";

const DEFAULTS = {
  small: { width: 340, height: 132 },
  big: { width: 340, height: 430 },
  bounds: { x: null, y: null },
  open: false,
  theme: "brown",
  tasks: []
};

let state = JSON.parse(JSON.stringify(DEFAULTS));
let win = null;
let tray = null;
let saveTimer = null;
let tickTimer = null;

/* ---------- الحالة ---------- */
function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    if (s && typeof s === "object") {
      state = Object.assign(state, s);
      state.small = Object.assign({}, DEFAULTS.small, s.small || {});
      state.big = Object.assign({}, DEFAULTS.big, s.big || {});
      state.bounds = Object.assign({}, DEFAULTS.bounds, s.bounds || {});
      if (!Array.isArray(state.tasks)) state.tasks = [];
    }
  } catch (e) {}
}
function saveState() {
  try { fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1)); } catch (e) {}
}
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveState, 350);
}

/* ---------- النافذة ---------- */
function createWindow() {
  const size = state.open ? state.big : state.small;
  const opts = {
    width: size.width,
    height: size.height,
    frame: false,
    transparent: process.env.FARES_OPAQUE ? false : true,
    resizable: true,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    backgroundColor: "#00000000",
    title: "فارس",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  };
  if (state.bounds.x != null && state.bounds.y != null) {
    opts.x = state.bounds.x;
    opts.y = state.bounds.y;
  }
  win = new BrowserWindow(opts);
  win.setAlwaysOnTop(true, "screen-saver");
  try { win.setVisibleOnAllWorkspaces(true); } catch (e) {}
  win.loadFile(path.join(__dirname, "widget.html"));
  win.once("ready-to-show", () => win.show());

  win.on("moved", () => {
    if (!win) return;
    const b = win.getBounds();
    state.bounds = { x: b.x, y: b.y };
    saveSoon();
  });
  win.on("closed", () => { win = null; });
}

function ensureWindow() {
  if (win && !win.isDestroyed()) return win;
  createWindow();
  return win;
}

function toggleWindow() {
  if (win && !win.isDestroyed() && win.isVisible()) win.hide();
  else { ensureWindow(); if (win) { win.show(); win.setAlwaysOnTop(true, "screen-saver"); } }
}

/* ---------- الأيقونة في صينية النظام ---------- */
function createTray() {
  try {
    const img = nativeImage.createFromDataURL("data:image/png;base64," + TRAY_PNG);
    tray = new Tray(img);
    tray.setToolTip("فارس لا يهاب التجربة");
    const menu = Menu.buildFromTemplate([
      { label: "إظهار / إخفاء الويدجت", click: toggleWindow },
      { label: "افتح البرنامج", click: () => { ensureWindow(); win.show(); } },
      { type: "separator" },
      { label: "خروج", click: () => app.quit() }
    ]);
    tray.setContextMenu(menu);
    tray.on("click", toggleWindow);
  } catch (e) {}
}

/* ---------- المهام والتنبيهات ---------- */
function pushTasks() {
  if (win && !win.isDestroyed()) win.webContents.send("tasks:changed", state.tasks);
}

function checkDue() {
  const now = Date.now();
  let changed = false;
  state.tasks.forEach((t) => {
    if (!t || t.done || t.notified || !t.when) return;
    if (t.when <= now) {
      t.notified = true;
      changed = true;
      try {
        const n = new Notification({
          title: "فارس لا يهاب التجربة",
          body: t.title,
          silent: false
        });
        n.show();
      } catch (e) {}
    }
  });
  if (changed) { saveSoon(); pushTasks(); }
}

/* ---------- IPC ---------- */
ipcMain.handle("app:init", () => ({
  tasks: state.tasks,
  small: state.small,
  big: state.big,
  open: state.open,
  theme: state.theme || "brown",
  version: app.getVersion()
}));

ipcMain.handle("theme:set", (e, name) => {
  state.theme = String(name || "brown").slice(0, 24);
  saveSoon();
  return state.theme;
});

ipcMain.handle("win:grow", (e, open) => {
  if (!win || win.isDestroyed()) return null;
  if (dragStart || sizeStart) return null;   /* مش بنغيّر الحجم وإحنا بنسحب أو بنكبّر */
  state.open = !!open;
  const size = open ? state.big : state.small;
  const b = win.getBounds();
  win.setBounds({ x: b.x, y: b.y, width: size.width, height: size.height });
  saveSoon();
  return size;
});

ipcMain.handle("win:resize", (e, w, h) => {
  if (!win || win.isDestroyed()) return null;
  const width = Math.max(300, Math.min(680, Math.round(w)));
  const height = Math.max(140, Math.min(820, Math.round(h)));
  const b = win.getBounds();
  win.setBounds({ x: b.x, y: b.y, width: width, height: height });
  state.big = { width: width, height: height };
  state.open = true;
  saveSoon();
  return { width: width, height: height };
});

let dragStart = null;
let dragCursor = null;
let sizeStart = null;
let sizeCursor = null;

/* السحب بيتحسب من مؤشر الشاشة نفسه (screen.getCursorScreenPoint) — مفيش إحداثيات
   بتيجي من الـrenderer، فمفيش أي احتمال لقلب الاتجاه أو مشكلة devicePixelRatio. */
ipcMain.handle("win:dragstart", () => {
  if (!win || win.isDestroyed()) return null;
  dragStart = win.getPosition();
  dragCursor = screen.getCursorScreenPoint();
  return { x: dragStart[0], y: dragStart[1] };
});

ipcMain.handle("win:dragmove", () => {
  if (!win || win.isDestroyed() || !dragStart || !dragCursor) return;
  const p = screen.getCursorScreenPoint();
  win.setPosition(
    Math.round(dragStart[0] + (p.x - dragCursor.x)),
    Math.round(dragStart[1] + (p.y - dragCursor.y))
  );
});

ipcMain.handle("win:dragend", () => {
  dragStart = null;
  dragCursor = null;
  if (win && !win.isDestroyed()) {
    const b = win.getBounds();
    state.bounds = { x: b.x, y: b.y };
    saveSoon();
  }
});

/* المقبض في تحت شمال: السحب لليسار بيوسّع، ولتحت بيطوّل */
ipcMain.handle("win:resizestart", () => {
  if (!win || win.isDestroyed()) return null;
  const b = win.getBounds();
  sizeStart = { x: b.x, y: b.y, width: b.width, height: b.height };
  sizeCursor = screen.getCursorScreenPoint();
  return sizeStart;
});

ipcMain.handle("win:resizemove", () => {
  if (!win || win.isDestroyed() || !sizeStart || !sizeCursor) return;
  const p = screen.getCursorScreenPoint();
  const width = Math.max(300, Math.min(680, Math.round(sizeStart.width + (sizeCursor.x - p.x))));
  const height = Math.max(140, Math.min(820, Math.round(sizeStart.height + (p.y - sizeCursor.y))));
  /* المقبض في تحت شمال: لما النافذة تتوسّع لليسار لازم طرفها الشمال يتحرك مع المؤشر */
  const x = Math.round(sizeStart.x + (sizeStart.width - width));
  win.setBounds({ x: x, y: sizeStart.y, width: width, height: height });
  state.big = { width: width, height: height };
  state.open = true;
});

ipcMain.handle("win:resizeend", () => {
  sizeStart = null;
  sizeCursor = null;
  saveSoon();
});

ipcMain.handle("win:close", () => { if (win && !win.isDestroyed()) win.hide(); });
ipcMain.handle("win:quit", () => app.quit());

ipcMain.handle("tasks:list", () => state.tasks);

ipcMain.handle("tasks:add", (e, task) => {
  if (!task || !task.title) return state.tasks;
  state.tasks.push({
    id: "t" + Date.now().toString(36) + Math.floor(Math.random() * 999).toString(36),
    title: String(task.title).slice(0, 200),
    when: Number(task.when) || 0,
    done: false,
    notified: false,
    createdAt: Date.now()
  });
  saveSoon();
  pushTasks();
  return state.tasks;
});

ipcMain.handle("tasks:toggle", (e, id) => {
  const t = state.tasks.find((x) => x.id === id);
  if (t) { t.done = !t.done; if (!t.done) t.notified = false; }
  saveSoon();
  pushTasks();
  return state.tasks;
});

ipcMain.handle("tasks:del", (e, id) => {
  state.tasks = state.tasks.filter((x) => x.id !== id);
  saveSoon();
  pushTasks();
  return state.tasks;
});

ipcMain.handle("tasks:test-notify", () => {
  try { new Notification({ title: "فارس لا يهاب التجربة", body: "التنبيهات شغالة ✅" }).show(); } catch (e) {}
  return true;
});

/* ---------- التشغيل ---------- */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    ensureWindow();
    if (win) win.show();
  });

  app.whenReady().then(() => {
    loadState();
    createWindow();
    createTray();
    tickTimer = setInterval(checkDue, 15000);
    checkDue();
  });

  app.on("window-all-closed", (e) => {
    /* الويدجت بتقفل بالخروج من الصينية بس */
  });

  app.on("before-quit", () => {
    if (tickTimer) clearInterval(tickTimer);
    saveState();
  });
}
