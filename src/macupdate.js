// Macs can't install an update themselves (no Apple signature): find out when there is a newer Mac build, and fetch it.
// The Mac builds are published separately from Windows and can lag behind, so ask the Mac release itself, never the
// Windows update feed.
const RELEASES = 'https://github.com/edwardisola/astmacbuild/releases/latest'; // redirects to .../releases/tag/v1.2.3
const SITE = 'https://www.asterriscode.com';

const { newer } = require('./version');
// '' when it can't tell
async function latestMac(fetch = globalThis.fetch) {
  const r = await fetch(RELEASES, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(20000) });
  const m = /\/releases\/tag\/v(\d+\.\d+\.\d+)$/.exec(r.url || '');
  return r.ok && m ? m[1] : '';
}
// the installer for this Mac's chip (an Intel build running on Apple silicon moves to the Apple silicon one)
const dmgUrl = (arch, translated) => SITE + (arch === 'arm64' || translated ? '/download/mac' : '/download/mac-intel') + '?from=update';

module.exports = { newer, latestMac, dmgUrl };
