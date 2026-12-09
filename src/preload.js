const { contextBridge, ipcRenderer, webUtils } = require('electron');
// Same bridge the UI used under WebView2: chrome.webview.postMessage / addEventListener('message')
const ls = [];
ipcRenderer.on('ui:msg', (_e, d) => ls.forEach((f) => f({ data: d })));
contextBridge.exposeInMainWorld('asterrisBridge', {
  postMessage: (m) => ipcRenderer.send('ui:post', m),
  postMessageWithAdditionalObjects: () => {}, // WebView2-only; files go through pathFor + postMessage instead (see docs.js)
  pathFor: (f) => { try { return (webUtils && webUtils.getPathForFile(f)) || ''; } catch { return ''; } }, // '' for pasted screenshots / browser images
  addEventListener: (t, f) => { if (t === 'message') ls.push(f); },
});
