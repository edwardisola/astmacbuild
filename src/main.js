process.env.ASTERRIS_HOME = process.env.ASTERRIS_HOME || require('path').join(require('os').homedir(), '.asterris-desktop'); // canvas, workers and keys live here
const { app, BrowserWindow, ipcMain, nativeTheme, shell } = require('electron');
const path = require('path');
const { Core } = require('./core/core');
let win, core;

// One Asterris at a time: a second copy would start every worker twice.
if (!app.requestSingleInstanceLock()) { app.quit(); }
else app.on('second-instance', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); } });

const toUI = (m) => { if (win && !win.isDestroyed()) win.webContents.send('ui:msg', m); };

/* ---------- updates: checks www.asterriscode.com/downloads (latest.yml), downloads in the background, installs on restart ---------- */
let updater = null, update = { state: 'idle', version: '', current: app.getVersion() };
function sendUpdate() { toUI({ type: 'update', ...update }); }
function setupUpdates() {
  if (!app.isPackaged) { update.state = 'dev'; return; } // running from source: nothing to update
  if (process.platform === 'darwin') { update.state = 'manual'; return; } // macOS auto-update needs an Apple-signed build; self-built Macs update by pulling + rebuilding
  try { updater = require('electron-updater').autoUpdater; } catch (e) { console.error('updater unavailable', e); return; }
  updater.autoDownload = true; updater.autoInstallOnAppQuit = true;
  updater.on('checking-for-update', () => { update.state = 'checking'; sendUpdate(); });
  updater.on('update-available', (i) => { update = { ...update, state: 'downloading', version: i.version, percent: 0 }; sendUpdate(); });
  updater.on('download-progress', (p) => { update.percent = Math.round(p.percent || 0); sendUpdate(); });
  updater.on('update-downloaded', (i) => { update = { ...update, state: 'ready', version: i.version }; sendUpdate(); });
  updater.on('update-not-available', () => { update.state = 'latest'; sendUpdate(); });
  updater.on('error', (e) => { update = { ...update, state: 'error', error: String((e && e.message) || e).slice(0, 200) }; sendUpdate(); });
  const check = () => updater.checkForUpdates().catch(() => {});
  setTimeout(check, 8000); setInterval(check, 4 * 60 * 60 * 1000);
}

app.whenReady().then(() => {
  core = new Core();
  win = new BrowserWindow({ width: 1400, height: 900, backgroundColor: '#0e0e12', title: 'Asterris', autoHideMenuBar: true, icon: path.join(__dirname, 'ui', 'logo.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  // web links (website, "get a key", docs) open in the user's browser, not in a bare app window
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  const push = (s) => toUI(s);
  core.onState(push);
  win.webContents.on('did-finish-load', () => { core.onState(push); sendUpdate(); });
  win.on('closed', () => core.offState(push));
  setupUpdates();
});
ipcMain.on('ui:post', (_e, m) => { try {
    if (m && m.type === 'titlebar') { nativeTheme.themeSource = m.dark ? 'dark' : 'light'; if (m.bg) win.setBackgroundColor(m.bg); return; }
    if (m && m.type === 'installUpdate') { if (updater && update.state === 'ready') { core?.shutdown(); updater.quitAndInstall(false, true); } return; }
    if (m && m.type === 'checkUpdate') { if (updater) updater.checkForUpdates().catch(() => {}); else sendUpdate(); return; }
    core.handle(m); } catch (e) { console.error(e); } });
app.on('window-all-closed', () => { core?.shutdown(); app.quit(); });
