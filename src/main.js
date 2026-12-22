process.env.ASTERRIS_HOME = process.env.ASTERRIS_HOME || require('path').join(require('os').homedir(), '.asterris-desktop'); // canvas, workers and keys live here
const { app, BrowserWindow, ipcMain, nativeTheme, shell, powerMonitor } = require('electron');
const path = require('path');
const { Core } = require('./core/core');
const { newer, latestMac, dmgUrl } = require('./macupdate');
const appZoom = require('./appzoom');
let win, core, zoom;

// One Asterris at a time: a second copy would start every worker twice.
if (!app.requestSingleInstanceLock()) { app.quit(); }
else app.on('second-instance', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); } });

const toUI = (m) => { if (win && !win.isDestroyed()) win.webContents.send('ui:msg', m); };
const google = require('./google').createGoogleSignIn({ open: (url) => shell.openExternal(url), done: (result) => {
  toUI({ type: 'googleSignIn', ...result });
  if (result.session && win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); app.focus({ steal: true }); win.focus(); } // back from the browser
} });

/* ---------- updates: checks www.asterriscode.com/downloads (latest.yml), downloads in the background, installs on restart ---------- */
let updater = null, update = { state: 'idle', version: '', current: app.getVersion() };
let checkNow = null, checkedAt = 0;
// at start, every 10 minutes, and on coming back to the window: a new version shows up without a restart
function keepChecking(check) {
  checkNow = () => { checkedAt = Date.now(); if (update.state !== 'downloading') check(); };
  setTimeout(checkNow, 8000); setInterval(checkNow, 10 * 60 * 1000);
  win.on('focus', () => { if (Date.now() - checkedAt > 2 * 60 * 1000) checkNow(); });
}
function sendUpdate() { toUI({ type: 'update', ...update }); }
function setupUpdates() {
  if (!app.isPackaged) { update.state = 'dev'; return; } // running from source: nothing to update
  if (process.platform === 'darwin') { watchForNewMac(); return; } // macOS auto-update needs an Apple-signed build; self-built Macs update by pulling + rebuilding
  try { updater = require('electron-updater').autoUpdater; } catch (e) { console.error('updater unavailable', e); return; }
  updater.autoDownload = true; updater.autoInstallOnAppQuit = true;
  // channels: a beta build reads beta.yml, a production build reads latest.yml and is never offered a beta (RELEASING.md)
  updater.channel = require('./version').isBeta(app.getVersion()) ? 'beta' : 'latest'; updater.allowPrerelease = false; updater.allowDowngrade = false;
  updater.on('checking-for-update', () => { update.state = 'checking'; sendUpdate(); });
  updater.on('update-available', (i) => { update = { ...update, state: 'downloading', version: i.version, percent: 0 }; sendUpdate(); });
  updater.on('download-progress', (p) => { update.percent = Math.round(p.percent || 0); sendUpdate(); });
  updater.on('update-downloaded', (i) => { update = { ...update, state: 'ready', version: i.version }; sendUpdate(); });
  updater.on('update-not-available', () => { update.state = 'latest'; sendUpdate(); });
  updater.on('error', (e) => { update = { ...update, state: 'error', error: String((e && e.message) || e).slice(0, 200) }; sendUpdate(); });
  keepChecking(() => updater.checkForUpdates().catch(() => {}));
}

// Macs can't install an update themselves: say when there is a newer Mac build (macupdate.js)
function watchForNewMac() {
  update.state = 'manual';
  const check = () => latestMac().then((v) => {
    if (!v) return;
    update = newer(v, app.getVersion()) ? { ...update, state: 'manualAvailable', version: v } : { ...update, state: 'latest' };
    sendUpdate();
  }).catch(() => {});
  keepChecking(check);
}

app.whenReady().then(() => {
  core = new Core();
  core.analytics.start(app.isPackaged, app.getVersion()); // anonymous usage counts, installed builds only
  win = new BrowserWindow({ width: 1400, height: 900, backgroundColor: '#0e0e12', title: 'Asterris', autoHideMenuBar: true, icon: path.join(__dirname, 'ui', 'logo.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true,
      backgroundThrottling: false } }); // a minimised window still renews the sign-in and answers other computers
  powerMonitor.on('resume', () => toUI({ type: 'authStale' })); // the sign-in may have expired during sleep
  zoom = appZoom.setup(win, process.env.ASTERRIS_HOME, toUI); // Ctrl +, Ctrl -, Ctrl 0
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
    if (m && m.type === 'appZoom') { if (zoom) zoom.zoom(Math.sign(+m.dir || 0)); return; }
    if (m && m.type === 'installUpdate') { if (updater && update.state === 'ready') { core?.shutdown(); updater.quitAndInstall(false, true); } return; }
    if (m && m.type === 'clipboardWrite') { require('electron').clipboard.writeText(String(m.text || '')); return; } // works without window focus, unlike navigator.clipboard
    if (m && m.type === 'googleSignIn') { google.start(); return; }
    if (m && m.type === 'googleCancel') { google.cancel(); return; }
    if (m && m.type === 'getMacUpdate') { shell.openExternal(dmgUrl(process.arch, app.runningUnderARM64Translation)); return; }
    if (m && m.type === 'checkUpdate') { if (checkNow) checkNow(); sendUpdate(); return; }
    if (m && (m.type === 'saveExport' || m.type === 'captureExport')) { saveExport(m).catch((e) => toUI({ type: 'toast', text: 'Export failed: ' + e.message })); return; }
    core.handle(m); } catch (e) { console.error(e); } });
// Figure exports: the page sends text (SVG/CSV/JSON) or a PNG, or asks for a screen capture of a rect; the user picks where to save.
const EXPORT_TYPES = { png: ['PNG image', 'png'], svg: ['SVG image', 'svg'], csv: ['CSV data', 'csv'], json: ['JSON data', 'json'] };
async function saveExport(m) {
  if (!win || win.isDestroyed()) return;
  const { dialog } = require('electron'), fs = require('fs');
  let buf;
  if (m.type === 'captureExport') {
    const z = win.webContents.getZoomFactor(), px = (v, min) => Math.max(min, Math.round((+v || 0) * z));
    const r = { x: px(m.x, 0), y: px(m.y, 0), width: px(m.w, 1), height: px(m.h, 1) };
    buf = (await win.webContents.capturePage(r)).toPNG();
  } else buf = m.base64 != null ? Buffer.from(String(m.base64), 'base64') : Buffer.from(String(m.text || ''), 'utf8');
  const name = path.basename(String(m.name || 'figure')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'figure';
  const t = EXPORT_TYPES[m.kind] || EXPORT_TYPES[path.extname(name).slice(1)] || ['File', '*'];
  const res = await dialog.showSaveDialog(win, { title: 'Export figure', defaultPath: path.join(app.getPath('downloads'), name), filters: [{ name: t[0], extensions: [t[1]] }] });
  if (res.canceled || !res.filePath) return;
  try { fs.writeFileSync(res.filePath, buf); toUI({ type: 'toast', text: 'Exported ' + path.basename(res.filePath) }); }
  catch (e) { toUI({ type: 'toast', text: 'Export failed: ' + e.message }); }
}
app.on('window-all-closed', () => { core?.shutdown(); app.quit(); });
