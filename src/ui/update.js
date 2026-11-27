/* Asterris update banner: shows while a new version downloads, then offers "Restart to update". */
(function () {
'use strict';
function post_(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
var bar = null, dismissed = '';
window.AsterisUpdate = {
  show: function (u) {
    window.AsterisVersion = u.current;
    var visible = (u.state === 'downloading' || u.state === 'ready') && dismissed !== u.version + u.state;
    if (!visible) { if (bar) bar.style.display = 'none'; return; }
    if (!bar) { bar = document.createElement('div'); bar.className = 'up-bar'; document.body.appendChild(bar); }
    bar.style.display = ''; bar.textContent = '';
    var txt = document.createElement('span');
    if (u.state === 'downloading') txt.textContent = 'Downloading Asterris ' + u.version + (u.percent ? ' · ' + u.percent + '%' : '') + '…';
    else txt.textContent = 'Asterris ' + u.version + ' is ready.';
    bar.appendChild(txt);
    if (u.state === 'ready') {
      var go = document.createElement('button'); go.className = 'up-go'; go.textContent = 'Restart to update';
      go.onclick = function () { go.disabled = true; go.textContent = 'Restarting…'; post_({ type: 'installUpdate' }); };
      var later = document.createElement('button'); later.className = 'up-later'; later.textContent = 'Later';
      later.title = 'It will also install the next time you quit Asterris';
      later.onclick = function () { dismissed = u.version + u.state; bar.style.display = 'none'; };
      bar.append(go, later);
    }
  }
};
})();
