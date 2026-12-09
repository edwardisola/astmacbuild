/* Asterris remote canvases, connection only. The backend (core/remote.js) decides what is sent and what to do with what
   arrives; this carries it. Messages go straight between your two computers (WebRTC, encrypted) once they have found each
   other, and over your private Realtime channel until then, or for good if the networks don't allow a direct connection.
   The channel is also how they find each other. */
(function () {
'use strict';
// public servers that only tell a computer its own internet address, so the other one can reach it
var ICE = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
var want = null, ch = null, joined = false, retry = 0, me = '', peers = {};
function post(m) { try { chrome.webview.postMessage(m); } catch (e) { } }
function sb() { return window.AsterrisAccount && window.AsterrisAccount.sb; }
function status(on) { post({ type: 'remoteStatus', connected: on }); }
function broadcast(payload) { if (ch && joined) ch.send({ type: 'broadcast', event: 'm', payload: payload }); }
function open(p) { return p && p.dc && p.dc.readyState === 'open'; }
function report() { post({ type: 'remoteDirect', ids: Object.keys(peers).filter(function (id) { return open(peers[id]); }) }); }

/* ---------- direct connections ---------- */
function closePeer(id) {
  var p = peers[id]; if (!p) return; delete peers[id];
  try { p.pc.close(); } catch (e) { }
  report();
}
function newPeer(id) {
  closePeer(id);
  var p = peers[id] = { pc: new RTCPeerConnection({ iceServers: ICE }), dc: null, queue: [], ice: [], at: Date.now() };
  p.pc.onicecandidate = function (e) { if (e.candidate) signal(id, { ice: e.candidate.toJSON() }); };
  p.pc.onconnectionstatechange = function () { var s = p.pc.connectionState; if ((s === 'failed' || s === 'closed' || s === 'disconnected') && peers[id] === p) closePeer(id); };
  p.pc.ondatachannel = function (e) { use(id, p, e.channel); };
  return p;
}
function use(id, p, dc) {
  p.dc = dc; dc.bufferedAmountLowThreshold = 1 << 20;
  dc.onopen = report;
  dc.onclose = function () { if (peers[id] === p) closePeer(id); };
  dc.onbufferedamountlow = function () { pump(p); };
  dc.onmessage = function (e) { try { var m = JSON.parse(e.data); if (m.from === id) post({ type: 'remoteIn', msg: m }); } catch (x) { } };
}
function pump(p) { while (p.queue.length && open(p) && p.dc.bufferedAmount < (4 << 20)) p.dc.send(p.queue.shift()); } // big files go as fast as the connection takes them
function signal(id, data) { broadcast({ rtc: data, from: me, to: [id] }); }
function call(id) { // the computer that wants to watch makes the offer
  var p = peers[id]; if (p && (open(p) || Date.now() - p.at < 30000)) return;
  if (!me || !window.RTCPeerConnection) return;
  p = newPeer(id); use(id, p, p.pc.createDataChannel('asterris', { ordered: true }));
  p.pc.createOffer().then(function (o) { return p.pc.setLocalDescription(o); }).then(function () { signal(id, { sdp: p.pc.localDescription.toJSON() }); }).catch(function () { });
}
function onSignal(m) {
  if (!me || !window.RTCPeerConnection || !m.to || m.to.indexOf(me) < 0 || !m.from) return;
  var id = m.from, d = m.rtc, p = peers[id];
  if (d.sdp && d.sdp.type === 'offer') p = newPeer(id);
  if (!p) return;
  if (d.ice) { if (p.pc.remoteDescription) p.pc.addIceCandidate(d.ice).catch(function () { }); else p.ice.push(d.ice); return; }
  p.pc.setRemoteDescription(d.sdp).then(function () {
    p.ice.splice(0).forEach(function (c) { p.pc.addIceCandidate(c).catch(function () { }); });
    if (d.sdp.type !== 'offer') return;
    return p.pc.createAnswer().then(function (a) { return p.pc.setLocalDescription(a); }).then(function () { signal(id, { sdp: p.pc.localDescription.toJSON() }); });
  }).catch(function () { });
}

/* ---------- the account channel ---------- */
function drop() {
  clearTimeout(retry); var c = ch; ch = null; joined = false;
  Object.keys(peers).forEach(closePeer);
  if (c) { try { sb().removeChannel(c); } catch (e) { } status(false); }
}
function join() {
  if (!want || ch || !sb()) return;
  sb().realtime.setAuth(want.token);
  var c = sb().channel('remote:' + want.userId, { config: { private: true, broadcast: { self: false } } }); ch = c;
  c.on('broadcast', { event: 'm' }, function (e) { var m = e.payload; if (!m) return; if (m.rtc) onSignal(m); else post({ type: 'remoteIn', msg: m }); });
  c.subscribe(function (st) {
    if (ch !== c) return;
    if (st === 'SUBSCRIBED') { joined = true; status(true); }
    else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED') { drop(); retry = setTimeout(join, 5000); }
  });
}
window.AsterisRemote = {
  // { userId, token } while signed in on a plan with remote control, else null
  set: function (c) {
    var other = !c || !want || want.userId !== c.userId; want = c;
    if (other) drop();
    if (!want) return;
    if (ch) sb().realtime.setAuth(want.token); else join();
  },
  self: function (id) { me = id; },
  send: function (msg) {
    var to = msg.to || [];
    if (msg.t === 'watch') to.forEach(call);
    if (to.length && to.every(function (id) { return open(peers[id]); })) {
      var text = JSON.stringify(msg);
      to.forEach(function (id) { peers[id].queue.push(text); pump(peers[id]); });
    } else broadcast(msg);
  }
};
})();
