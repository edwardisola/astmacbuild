'use strict';
// Anonymous usage counts, sent to PostHog. This file is the only place that sends them and the only place that holds the
// project's key and host: while either is empty, nothing is sent. What can go out is fixed here: a random id for this
// install, the version, the system, and the names below. Never anything typed, a file name or path, a worker's or
// person's name, an email address or a key.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { isBeta } = require('../version');

const CONFIG = {
  key: '', // the PostHog project's public key (phc_...)
  host: '', // for example https://eu.i.posthog.com
};
const FEATURES = ['worker_added', 'clock_set', 'assistant_used'];
const SYSTEMS = { win32: 'Windows', darwin: 'Mac OS X', linux: 'Linux' };

class Analytics {
  constructor(core, root) { this.core = core; this.file = path.join(root, 'analytics-id'); this.on = false; this.version = ''; }
  // from main.js, for an installed build only: running from source (development, tests) is never counted
  start(installed, version) { this.on = !!installed; this.version = String(version || ''); this.send('app_started'); }
  used(feature) { if (FEATURES.includes(feature)) this.send('feature_used', { feature }); }
  // a random number made here and tied to nothing; made only when something is about to be sent
  id() {
    try { const v = fs.readFileSync(this.file, 'utf8').trim(); if (/^[0-9a-f-]{36}$/.test(v)) return v; } catch {}
    const v = crypto.randomUUID();
    try { fs.writeFileSync(this.file, v); } catch {}
    return v;
  }
  send(event, extra) {
    try {
      if (!this.on || !CONFIG.key || !CONFIG.host || this.core.settings.shareUsage === false) return; // the off switch in Settings
      const body = { api_key: CONFIG.key, event, distinct_id: this.id(), timestamp: new Date().toISOString(), properties: {
        ...extra, $process_person_profile: false, $geoip_disable: true, // no person profile, no location from the address
        $app_version: this.version, channel: isBeta(this.version) ? 'beta' : 'stable',
        $os: SYSTEMS[process.platform] || 'Other', $os_version: process.getSystemVersion ? process.getSystemVersion() : os.release(),
      } };
      // no retry, no queue: a count that doesn't arrive is simply lost, and nothing is ever shown to the user
      fetch(CONFIG.host.replace(/\/+$/, '') + '/i/v0/e/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) })
        .then((r) => r.arrayBuffer()).catch(() => {});
    } catch {}
  }
}

module.exports = { Analytics, CONFIG };
