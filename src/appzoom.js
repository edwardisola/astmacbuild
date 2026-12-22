// Zooming the whole window: Ctrl (⌘ on a Mac) with + or -, and Ctrl+0 for 100%. The level is kept in zoom.json, not in
// Chromium's own saved zoom: an older version could leave a window zoomed far out with no way back, and this replaces it.
const { Menu } = require('electron');
const fs = require('fs'), path = require('path');

const STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const snap = (f) => STEPS.reduce((a, b) => (Math.abs(b - f) < Math.abs(a - f) ? b : a));
function next(f, dir) { // dir: 1 in, -1 out, 0 reset
  if (!dir) return 1;
  const i = STEPS.indexOf(snap(f));
  return STEPS[Math.max(0, Math.min(STEPS.length - 1, i + Math.sign(dir)))];
}
// which way a key press zooms, or null when it isn't a zoom key. Ctrl+Alt is AltGr on many keyboards: left alone
function dirOf(i, mac) {
  if (i.type !== 'keyDown' && i.type !== 'rawKeyDown') return null;
  if (!(mac ? i.meta : i.control) || i.alt) return null;
  if (i.key === '+' || i.key === '=' || i.code === 'NumpadAdd') return 1;
  if (i.key === '-' || i.key === '_' || i.code === 'NumpadSubtract') return -1;
  if (i.key === '0' || i.code === 'Digit0' || i.code === 'Numpad0') return 0;
  return null;
}

function setup(win, home, toUI) {
  const file = path.join(home, 'zoom.json'), mac = process.platform === 'darwin';
  let factor = 1;
  try { const f = +JSON.parse(fs.readFileSync(file, 'utf8')).factor; if (f > 0) factor = snap(f); } catch {}
  const wc = win.webContents;
  const tell = (show) => toUI({ type: 'appZoom', factor, min: factor <= STEPS[0], max: factor >= STEPS[STEPS.length - 1], show: !!show });
  const zoom = (dir) => {
    factor = next(factor, dir); wc.setZoomFactor(factor);
    try { fs.writeFileSync(file, JSON.stringify({ factor })); } catch {}
    tell(true);
  };
  // before the page sees the key, so it works in terminals, text boxes and the pages inside browser cards
  wc.on('before-input-event', (e, i) => { const d = dirOf(i, mac); if (d !== null) { e.preventDefault(); zoom(d); } });
  wc.on('did-finish-load', () => { wc.setZoomFactor(factor); tell(false); });
  // Electron's own menu (Alt) has zoom items that would change the level behind our back
  const item = (label, accelerator, dir) => ({ label, accelerator, click: () => zoom(dir) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([...(mac ? [{ role: 'appMenu' }] : []), { role: 'fileMenu' }, { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' },
      item('Zoom In', 'CmdOrCtrl+=', 1), item('Zoom Out', 'CmdOrCtrl+-', -1), item('Actual Size', 'CmdOrCtrl+0', 0), { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' }]));
  return { zoom, factor: () => factor };
}
module.exports = { setup, next, dirOf, STEPS };
