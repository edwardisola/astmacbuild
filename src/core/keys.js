// Asterris API keys: Anthropic, OpenAI, Gemini and OpenRouter keys for workers that use an API instead of a subscription.
// Keys are encrypted with the operating system's keychain (Electron safeStorage: DPAPI on Windows, Keychain on macOS)
// and stored only on this computer. They are never sent to the UI, to Supabase or anywhere else; only "is a key saved" is shared.
const fs = require('fs'), path = require('path');

const PROVIDERS = {
  anthropic: { label: 'Anthropic API', hint: 'sk-ant-…', url: 'https://console.anthropic.com/settings/keys' },
  openai: { label: 'OpenAI API', hint: 'sk-…', url: 'https://platform.openai.com/api-keys' },
  gemini: { label: 'Gemini API (Google AI Studio)', hint: 'AIza…', url: 'https://aistudio.google.com/app/apikey' },
  openrouter: { label: 'OpenRouter', hint: 'sk-or-…', url: 'https://openrouter.ai/settings/keys' },
};

function safeStorage() { try { const s = require('electron').safeStorage; return s && s.isEncryptionAvailable() ? s : null; } catch { return null; } }

class Keys {
  constructor(home) { this.file = path.join(home, 'keys.json'); try { this.enc = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {}; } catch { this.enc = {}; } }
  has(p) { return !!this.enc[p]; }
  get(p) {
    const s = safeStorage(), v = this.enc[p]; if (!s || !v) return '';
    try { return s.decryptString(Buffer.from(v, 'base64')); } catch { return ''; }
  }
  set(p, key) {
    if (!PROVIDERS[p]) return 'Unknown provider';
    key = String(key || '').trim();
    if (!key) { delete this.enc[p]; this.save(); return ''; }
    if (key.length > 400 || /\s/.test(key)) return 'That doesn’t look like an API key';
    const s = safeStorage(); if (!s) return 'This computer can’t encrypt secrets right now, so the key was not saved';
    this.enc[p] = s.encryptString(key).toString('base64'); this.save(); return '';
  }
  save() { try { fs.writeFileSync(this.file, JSON.stringify(this.enc)); } catch {} }
  state() { const o = {}; for (const p of Object.keys(PROVIDERS)) o[p] = { label: PROVIDERS[p].label, saved: this.has(p), hint: PROVIDERS[p].hint, url: PROVIDERS[p].url }; return { providers: o, encryption: !!safeStorage() }; }
}
module.exports = { Keys, PROVIDERS };
