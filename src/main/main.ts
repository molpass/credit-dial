import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, powerMonitor, screen, shell, Tray } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { format, resolveLang, stringsFor, type StringKey } from '../core/i18n';
import { providers } from '../providers';
import type { Lang, SettingsView } from '../shared/types';
import { Engine, type AlertEvent } from './engine';
import { SecretStore } from './secrets';
import { UpdateChecker } from './updates';

const PANEL_WIDTH = 360;
const SETTINGS_SIZE = { width: 620, height: 460 };
/** After waking from sleep the network may need a moment; the query waits this long. */
const RESUME_DELAY_MS = 30_000;

// One data folder for development runs, the probe and the packaged app. CREDIT_DIAL_DATA_DIR
// points a run at another folder, so that checks never touch the user's settings, keys or logins
// (and never meet the single-instance lock of the user's running app).
app.setPath('userData', process.env.CREDIT_DIAL_DATA_DIR || path.join(app.getPath('appData'), 'credit-dial'));

let tray: Tray | undefined;
let panel: BrowserWindow | undefined;
let settingsWindow: BrowserWindow | undefined;
let engine: Engine;
let timer: NodeJS.Timeout | undefined;
let updates: UpdateChecker;
let quitting = false;

const asset = (name: string) => path.join(__dirname, '..', 'assets', name);
const page = (name: string) => path.join(__dirname, '..', 'renderer', name);

function lang(): Lang {
  return resolveLang(engine.settings.lang, app.getLocale());
}

function t(key: StringKey, values: Record<string, string | number> = {}): string {
  return format(stringsFor(lang())[key], values);
}

function webPreferences() {
  return { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true };
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/** Windows that only ever show the app's own pages: no navigation, links open in the browser. */
function lockDown(win: BrowserWindow): void {
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isHttpUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
}

function createPanel(): BrowserWindow {
  const win = new BrowserWindow({
    width: PANEL_WIDTH,
    height: 420,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: webPreferences(),
  });
  lockDown(win);
  void win.loadFile(page('panel.html'));
  win.on('blur', () => {
    if (!win.webContents.isDevToolsOpened()) win.hide();
  });
  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });
  return win;
}

/** Puts the panel next to the tray icon, inside the work area of the display the tray is on. */
function placePanel(): void {
  if (!panel || !tray) return;
  const trayBounds = tray.getBounds();
  const area = screen.getDisplayMatching(trayBounds).workArea;
  const { width, height } = panel.getBounds();
  const margin = 8;
  let x = Math.round(trayBounds.x + trayBounds.width / 2 - width / 2);
  x = Math.min(area.x + area.width - width - margin, Math.max(area.x + margin, x));
  // Taskbar at the top: open below it. Otherwise open above the bottom edge of the work area.
  const y = trayBounds.y < area.y + area.height / 2 && trayBounds.y <= area.y ? area.y + margin : area.y + area.height - height - margin;
  panel.setPosition(x, y, false);
}

function togglePanel(): void {
  panel ??= createPanel();
  if (panel.isVisible()) {
    panel.hide();
    return;
  }
  placePanel();
  panel.show();
  panel.focus();
  void engine.refreshAll();
}

function openSettings(tab?: string): void {
  if (settingsWindow) {
    if (tab) void settingsWindow.loadFile(page('settings.html'), { hash: tab });
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    ...SETTINGS_SIZE,
    useContentSize: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    title: `${t('appName')} — ${t('settings')}`,
    icon: asset('icon.png'),
    webPreferences: webPreferences(),
  });
  settingsWindow.setMenu(null);
  lockDown(settingsWindow);
  void settingsWindow.loadFile(page('settings.html'), tab ? { hash: tab } : undefined);
  settingsWindow.on('closed', () => {
    settingsWindow = undefined;
  });
}

function showAlert(event: AlertEvent): void {
  const values = { name: event.providerName, pct: event.percent, n: event.kind === 'planDepleted' ? event.purchased : event.days };
  const keys: Record<AlertEvent['kind'], [StringKey, StringKey]> = {
    resetSoon: ['nResetSoonTitle', 'nResetSoonBody'],
    planDepleted: ['nPlanDepletedTitle', 'nPlanDepletedBody'],
    low: ['nLowTitle', 'nLowBody'],
  };
  const [title, body] = keys[event.kind];
  let text =
    event.kind === 'low' && event.prepaid
      ? t('nLowBalanceBody', { amount: event.remaining.toLocaleString(lang(), { style: 'currency', currency: 'USD' }) })
      : t(body, values);
  if (event.pendingGrant && (event.kind === 'low' || event.kind === 'planDepleted')) text += t('pendingSuffix');
  notify(t(title, values), text);
}

function notify(title: string, body: string, onClick: () => void = () => (panel?.isVisible() ? undefined : togglePanel())): void {
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title, body, icon: asset('icon.png') });
  notification.on('click', onClick);
  notification.show();
}

function applySettings(): void {
  clearInterval(timer);
  timer = undefined;
  const minutes = engine.settings.refreshMinutes;
  if (minutes > 0) timer = setInterval(() => void engine.refreshAll(), minutes * 60_000);
  if (engine.settings.updateCheck) updates.start();
  else updates.stop();
  // Development runs would register the bare Electron binary, so only the packaged app registers.
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: engine.settings.launchAtLogin });
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: t('open'), click: () => togglePanel() },
      { label: t('refresh'), click: () => void engine.refreshAll() },
      { label: t('settings'), click: () => openSettings() },
      { type: 'separator' },
      { label: t('quit'), click: () => app.quit() },
    ]),
  );
}

function settingsView(): SettingsView {
  return {
    settings: engine.settings,
    version: app.getVersion(),
    firstRun: engine.firstRun,
    update: engine.settings.updateCheck ? updates.latest() : undefined,
    providers: providers.map((p) => {
      const { limit, reset } = engine.resolved(p);
      return {
        id: p.id,
        name: p.name,
        authKind: p.auth.kind,
        group: p.group,
        unit: p.unit,
        manualQuota: p.group === 'subscription',
        defaultMonthlyQuota: p.manual?.defaultMonthlyQuota,
        hasSecret: engine.hasSecret(p),
        keyHelpUrl: p.auth.kind === 'apiKey' ? p.auth.keyHelpUrl : undefined,
        limit: limit?.value,
        limitSource: limit?.source,
        resetAt: reset?.value,
        resetSource: reset?.source,
      };
    }),
  };
}

function registerIpc(): void {
  ipcMain.handle('strings', () => ({ lang: lang(), strings: stringsFor(lang()) }));
  ipcMain.handle('cards', () => engine.cards());
  ipcMain.handle('refresh', () => engine.refreshAll());
  ipcMain.handle('openSettings', (_e, tab: unknown) =>
    openSettings(tab === 'services' || providers.some((p) => p.id === tab) ? (tab as string) : undefined),
  );
  ipcMain.handle('quit', () => app.quit());
  ipcMain.handle('getSettings', () => settingsView());
  ipcMain.handle('saveSettings', (_e, raw: unknown) => {
    const before = lang();
    engine.saveSettings(raw);
    applySettings();
    if (lang() !== before) {
      panel?.webContents.reload();
      settingsWindow?.webContents.reload();
    }
    void engine.refreshAll(true);
  });
  ipcMain.handle('setApiKey', (_e, id: unknown, key: unknown) => {
    if (typeof id !== 'string' || typeof key !== 'string') return false;
    try {
      engine.setApiKey(id, key);
    } catch {
      return false;
    }
    void engine.refreshAll(true);
    return true;
  });
  ipcMain.handle('clearSecret', (_e, id: unknown, everything: unknown) => {
    if (typeof id === 'string' && providers.some((p) => p.id === id)) engine.clearSecret(id, everything === true);
  });
  ipcMain.handle('login', async (_e, id: unknown) => {
    if (typeof id !== 'string') return { ok: false, error: 'invalid' };
    try {
      await engine.login(id);
      void engine.refreshAll(true);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message.slice(0, 120) : 'unknown' };
    }
  });
  ipcMain.handle('resize', (event, height: unknown) => {
    if (!panel || event.sender !== panel.webContents || typeof height !== 'number') return;
    const area = screen.getDisplayMatching(panel.getBounds()).workArea;
    const h = Math.round(Math.min(area.height - 16, Math.max(120, height)));
    if (h === panel.getBounds().height) return;
    panel.setBounds({ ...panel.getBounds(), height: h });
    placePanel();
  });
  ipcMain.handle('openExternal', (_e, url: unknown) => {
    if (typeof url === 'string' && isHttpUrl(url)) void shell.openExternal(url);
  });
  ipcMain.handle('getUpdate', () => (engine.settings.updateCheck ? updates.latest() : undefined));
  ipcMain.handle('openDiagnostics', () => {
    const file = engine.diagnosticsFile();
    if (fs.existsSync(file)) shell.showItemInFolder(file);
    else void shell.openPath(path.dirname(file));
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!panel?.isVisible()) togglePanel();
  });
  app.on('before-quit', () => {
    quitting = true;
  });
  // A tray app keeps running with no window open.
  app.on('window-all-closed', () => undefined);

  void app.whenReady().then(() => {
    app.setAppUserModelId('com.molpass.creditdial');
    const dir = app.getPath('userData');
    engine = new Engine(
      dir,
      new SecretStore(dir),
      (url) => shell.openExternal(url),
      (cards) => {
        if (panel && !panel.isDestroyed()) panel.webContents.send('cards', cards);
      },
      showAlert,
      { onLoginRequired: (name) => notify(t('nLoginTitle', { name }), t('nLoginBody')), appVersion: app.getVersion() },
    );
    updates = new UpdateChecker(dir, app.getVersion(), (info) => {
      notify(t('nUpdateTitle', { v: info.version }), t('nUpdateBody'), () => void shell.openExternal(info.url));
      panel?.webContents.send('cards', engine.cards());
    });
    registerIpc();
    powerMonitor.on('resume', () => setTimeout(() => void engine.refreshAll(), RESUME_DELAY_MS));
    tray = new Tray(nativeImage.createFromPath(asset('tray.png')));
    tray.setToolTip(t('appName'));
    tray.on('click', () => togglePanel());
    applySettings();
    panel = createPanel();
    void engine.refreshAll();
    if (process.argv.includes('--show')) panel.once('ready-to-show', () => togglePanel());
    // Nothing is set up yet: start on the list of services.
    if (engine.firstRun) openSettings('services');
  });
}
