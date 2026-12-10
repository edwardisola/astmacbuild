// Antigravity CLI (agy) conversations, for the same chat view Claude Code workers get. agy keeps each one in
// ~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript(_full).jsonl. It takes no session id up front,
// so a worker's conversation is the newest one in which Asterris spoke to it: its setup message (which holds the
// worker's own folder id) or the last prompt sent to it.
const fs = require('fs'), path = require('path'), os = require('os');

const brain = () => path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain');
const PART = 2 << 20; // a long transcript is only searched at both ends
const HIDDEN = new Set(['update_focus', 'update_steps']); // agy's own bookkeeping

function userText(content) {
  const s = String(content || ''), m = /<USER_REQUEST>\r?\n?([\s\S]*?)\r?\n?<\/USER_REQUEST>/.exec(s);
  return (m ? m[1] : s).replace(/\r\n?/g, '\n').trim();
}
// tool arguments arrive as JSON-encoded strings
const arg = (v) => { if (typeof v !== 'string') return ''; if (v[0] === '"') { try { return String(JSON.parse(v)); } catch {} } return v; };
function toolLine(t) {
  const a = t.args || {}, name = String(t.name || 'tool');
  if (name === 'run_command') return 'Ran: ' + arg(a.CommandLine).split('\n')[0];
  const f = arg(a.Path || a.AbsolutePath || a.TargetFile);
  return f ? name + ' ' + path.basename(f.replace(/\\/g, '/')) : name;
}
// the chat turns one transcript line adds: [role, text]
function turns(line) {
  if (line[0] !== '{') return [];
  let r; try { r = JSON.parse(line); } catch { return []; }
  const out = [];
  if (r.type === 'USER_INPUT') { const t = userText(r.content); if (t) out.push(['user', t]); }
  else if (r.type === 'PLANNER_RESPONSE') {
    const t = String(r.content || '').trim(); if (t) out.push(['assistant', t]);
    for (const c of Array.isArray(r.tool_calls) ? r.tool_calls : []) if (!HIDDEN.has(c.name)) out.push(['tool', toolLine(c).slice(0, 160)]);
  }
  return out;
}

// only what was said TO the agent counts, so a worker that merely lists another's folder isn't mistaken for it
function spokenTo(file, size, needles) {
  const fd = fs.openSync(file, 'r');
  try {
    const read = (from, len) => { const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, from); return b.toString('utf8'); };
    const text = size <= 2 * PART ? read(0, size) : read(0, PART) + '\n' + read(size - PART, PART);
    return text.split('\n').some((l) => l.includes('USER_INPUT') && turns(l).some(([role, t]) => role === 'user' && needles.some((n) => t.includes(n))));
  } finally { fs.closeSync(fd); }
}
function search(needles, since, seen) {
  let dirs; try { dirs = fs.readdirSync(brain()); } catch { return ''; }
  const files = [];
  for (const d of dirs) {
    for (const name of ['transcript_full.jsonl', 'transcript.jsonl']) { // the short one cuts long replies off
      const p = path.join(brain(), d, '.system_generated', 'logs', name);
      let st; try { st = fs.statSync(p); } catch { continue; }
      if (st.mtimeMs >= since) files.push({ p, at: st.mtimeMs, size: st.size });
      break;
    }
  }
  const key = needles.join('\n');
  for (const f of files.sort((a, b) => b.at - a.at)) {
    let hit = seen.get(f.p);
    if (!hit || hit.size !== f.size || hit.key !== key) {
      let yes = false; try { yes = spokenTo(f.p, f.size, needles); } catch {}
      seen.set(f.p, (hit = { size: f.size, key, yes }));
    }
    if (hit.yes) return f.p;
  }
  return '';
}
// the transcript for this worker ('' until there is one); `memo` is kept per worker, and it looks at most every 2 s
function locate(w, memo) {
  const needles = [w.m.id]; if (w.lastSent && w.lastSent.length >= 24) needles.push(w.lastSent.slice(0, 400));
  const key = needles.join('\n');
  if (memo.key === key && Date.now() - memo.at < 2000) return memo.found;
  memo.key = key; memo.at = Date.now(); memo.seen = memo.seen || new Map();
  memo.found = search(needles, (w.m.agentStartedAt || 0) - 5000, memo.seen) || memo.found || '';
  return memo.found;
}
module.exports = { locate, turns };
