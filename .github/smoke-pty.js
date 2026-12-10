// Workers are terminals: check the packaged app can actually start one. Run by the packaged app itself, as Node.
const path = require('path');
const pty = require(path.join(process.argv[2], 'Contents/Resources/app.asar/node_modules/node-pty'));
const p = pty.spawn('/bin/sh', ['-c', 'echo terminal-works'], { cols: 80, rows: 24, cwd: '/tmp', env: process.env });
let out = '';
p.onData((d) => (out += d));
p.onExit(() => {
  const ok = out.includes('terminal-works');
  console.log(ok ? 'terminal ok' : 'terminal failed: ' + out);
  process.exit(ok ? 0 : 1);
});
setTimeout(() => { console.log('terminal timed out'); process.exit(1); }, 15000);
