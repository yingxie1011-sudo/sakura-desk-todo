const { app, BrowserWindow, ipcMain, Menu, screen, nativeImage, dialog } = require('electron');
const fs = require('fs');
const path = require('path');

const EXPANDED = { width: 408, height: 700 };
const COLLAPSED = { width: 200, height: 214 };
const APP_ID = 'com.sakura.desktop-todo';
const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';

app.setName('小樱待办');
app.setPath('userData', path.join(app.getPath('appData'), 'SakuraTodo'));
if (isWin) app.setAppUserModelId(APP_ID);

function appIcon() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png'));
  return icon.isEmpty() ? undefined : icon;
}

let win = null;
let cache = null;
let appliedLogin = null;

function stateFile() {
  return path.join(app.getPath('userData'), 'state.json');
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

function cleanTitle(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function sanitize(input) {
  const src = input && typeof input === 'object' ? input : {};
  const todos = Array.isArray(src.todos)
    ? src.todos.slice(0, 200).map((item) => {
        const title = cleanTitle(item && item.title);
        if (!title) return null;
        return {
          id: String(item.id || '').slice(0, 40) || String(Date.now()),
          title,
          done: !!item.done,
          createdAt: Number(item.createdAt) || Date.now(),
          doneAt: item.doneAt ? Number(item.doneAt) : null,
        };
      }).filter(Boolean)
    : [];

  const habits = Array.isArray(src.habits)
    ? src.habits.slice(0, 80).map((item) => {
        const title = cleanTitle(item && item.title);
        if (!title) return null;
        const days = Array.isArray(item.days)
          ? [...new Set(item.days.filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day)))].slice(-500)
          : [];
        return {
          id: String(item.id || '').slice(0, 40) || String(Date.now()),
          title,
          createdAt: Number(item.createdAt) || Date.now(),
          days,
        };
      }).filter(Boolean)
    : [];

  const settings = src.settings || {};
  return {
    todos,
    habits,
    settings: {
      offHour: clampInt(settings.offHour, 0, 23, 18),
      offMinute: clampInt(settings.offMinute, 0, 59, 0),
      launchAtLogin: settings.launchAtLogin !== false,
      alwaysOnTop: !!settings.alwaysOnTop,
      appearance: settings.appearance && typeof settings.appearance === 'object' ? settings.appearance : undefined,
    },
  };
}

function readState() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    cache = {};
  }
  const clean = sanitize(cache);
  clean.bounds = cache.bounds && Number.isFinite(cache.bounds.x) ? cache.bounds : null;
  cache = clean;
  return cache;
}

function writeState(next) {
  cache = next;
  fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
  fs.writeFileSync(stateFile(), JSON.stringify(next, null, 2));
}

function syncLoginItem(enabled) {
  if (!app.isPackaged || appliedLogin === enabled) return;
  appliedLogin = enabled;
  try {
    const settings = {
      openAtLogin: !!enabled,
      openAsHidden: false,
    };
    if (isWin) {
      settings.path = process.execPath;
      settings.args = [];
    }
    app.setLoginItemSettings(settings);
  } catch (error) {
    console.error('无法写入开机启动', error);
  }
}

function applyRuntime(settings) {
  if (win && !win.isDestroyed()) {
    win.setAlwaysOnTop(!!settings.alwaysOnTop, 'floating');
  }
  syncLoginItem(!!settings.launchAtLogin);
}

function pointOnScreen(x, y) {
  return screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    return x >= area.x - 20 && x <= area.x + area.width - 80 && y >= area.y - 20 && y <= area.y + area.height - 80;
  });
}

function initialOrigin() {
  const saved = readState().bounds;
  if (saved && pointOnScreen(saved.x, saved.y)) return { x: saved.x, y: saved.y };
  const area = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(area.x + area.width - EXPANDED.width - 24),
    y: Math.round(area.y + 28),
  };
}

function installMenu() {
  if (!isMac) {
    Menu.setApplicationMenu(null);
    return;
  }
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const origin = initialOrigin();
  const options = {
    x: origin.x,
    y: origin.y,
    width: EXPANDED.width,
    height: EXPANDED.height,
    transparent: true,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    backgroundColor: '#00000000',
    title: '小樱待办',
    icon: appIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
  if (isWin) {
    options.thickFrame = false;
    options.roundedCorners = false;
  }
  win = new BrowserWindow(options);

  win.once('ready-to-show', () => {
    win.show();
    app.focus({ steal: true });
  });
  win.on('moved', () => {
    clearTimeout(createWindow.timer);
    createWindow.timer = setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      const bounds = win.getBounds();
      const state = readState();
      state.bounds = { x: bounds.x, y: bounds.y };
      writeState(state);
    }, 180);
  });

  win.webContents.setZoomFactor(0.8);
  win.webContents.on('console-message', (_event, _level, message) => {
    console.log('[ui]', message);
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  applyRuntime(readState().settings);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.whenReady().then(() => {
    const icon = appIcon();
    if (icon && isMac && app.dock) app.dock.setIcon(icon);
    installMenu();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else if (win && !win.isDestroyed()) win.show();
    });
  });
}

app.on('window-all-closed', () => {
  app.quit();
});

ipcMain.handle('state:load', () => {
  console.log('读取待办');
  const state = readState();
  return {
    todos: state.todos,
    habits: state.habits,
    settings: state.settings,
  };
});

ipcMain.handle('state:save', (_event, incoming) => {
  const clean = sanitize(incoming);
  const prev = readState();
  const next = { ...clean, bounds: prev.bounds };
  writeState(next);
  applyRuntime(next.settings);
  return { todos: next.todos, habits: next.habits, settings: next.settings };
});

ipcMain.on('window:nudge', (event, delta) => {
  const target = BrowserWindow.fromWebContents(event.sender);
  if (!target || !delta) return;
  const dx = Number(delta.dx) || 0;
  const dy = Number(delta.dy) || 0;
  const [x, y] = target.getPosition();
  target.setPosition(Math.round(x + dx), Math.round(y + dy));
});

ipcMain.handle('window:collapse', (event, collapsed) => {
  const target = BrowserWindow.fromWebContents(event.sender);
  if (!target) return false;
  const [x, y] = target.getPosition();
  const size = collapsed ? COLLAPSED : EXPANDED;
  target.setBounds({ x, y, width: size.width, height: size.height });
  return true;
});

ipcMain.handle('window:close', () => {
  app.quit();
});

function exportName() {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('');
  return `小樱待办-${stamp}.json`;
}

ipcMain.handle('todo:export', async (event, payload) => {
  const target = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showSaveDialog(target || undefined, {
    title: '导出待办',
    defaultPath: exportName(),
    filters: [{ name: '待办备份', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  const clean = sanitize(payload);
  const data = {
    app: 'sakura-todo',
    version: 1,
    exportedAt: new Date().toISOString(),
    todos: clean.todos,
    habits: clean.habits,
  };
  fs.writeFileSync(result.filePath, JSON.stringify(data, null, 2));
  return { ok: true, path: result.filePath };
});

ipcMain.handle('todo:import', async (event) => {
  const target = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(target || undefined, {
    title: '导入待办',
    properties: ['openFile'],
    filters: [{ name: '待办备份', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
  try {
    const raw = JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8'));
    const clean = sanitize(raw);
    return { ok: true, todos: clean.todos, habits: clean.habits };
  } catch (error) {
    return { ok: false, error: '这个文件读不出来，请选之前导出的待办文件。' };
  }
});
