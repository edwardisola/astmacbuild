const { contextBridge, ipcRenderer } = require('electron');
// Same bridge the UI used under WebView2: chrome.webview.postMessage / addEventListener('message')
const ls = [];
ipcRenderer.on('ui:msg', (_e, d) => ls.forEach((f) => f({ data: d })));
contextBridge.exposeInMainWorld('asterrisBridge', {
  postMessage: (m) => ipcRenderer.send('ui:post', m),
  postMessageWithAdditionalObjects: () => {},
  addEventListener: (t, f) => { if (t === 'message') ls.push(f); },
});
