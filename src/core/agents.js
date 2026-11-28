// Asterris agent registry: which coding-agent CLIs a worker can run, how to find them on this machine,
// and how to launch / resume them. Uses each CLI's own sign-in (subscription or API key); Asterris never handles credentials.
// Part of the Asterris desktop app backend (runs in the Electron main process).
const fs = require('fs'), os = require('os'), path = require('path');
const { execFile } = require('child_process');

const home = os.homedir();
const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
const q = (s) => (process.platform === 'win32' ? `'${String(s).replace(/'/g, "''")}'` : `"${String(s).replace(/"/g, '\\"')}"`);
const safeModel = (m) => (/^[\w.\[\]:-]+$/.test(m || '') ? m : '');

const AGENTS = {
  claude: {
    label: 'Claude Code', vendor: 'Anthropic', install: 'npm install -g @anthropic-ai/claude-code', signIn: 'Run `claude` and log in with your Claude subscription or an API key.',
    models: [['', 'default'], ['fable', 'Fable'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']],
    efforts: true, transcript: true,
    signedIn: () => exists(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), '.credentials.json')) || !!process.env.ANTHROPIC_API_KEY || null,
    // Claude can be given a session id up front, so a worker always resumes its own conversation.
    args(m, ctx) {
      let a = (ctx.resumed ? '--resume ' : '--session-id ') + m.sessionId + ' --add-dir ' + q(ctx.busDir);
      if (safeModel(m.model)) a += ' --model ' + m.model;
      if (/^[a-z]+$/.test(m.effort || '')) a += ' --effort ' + m.effort;
      return a;
    },
    busy: /esc to interrupt|to interrupt\)/i,
    needs: /Enter to confirm|Esc to cancel|Do you want to|trust this folder|Do you trust|Yes, proceed|Press Enter|to select ·|Esc to exit/i,
    idle: /\? for shortcuts|shift\+tab to cycle|bypass permissions on|accept edits on|plan mode on|for shortcuts/i,
  },
  codex: {
    label: 'Codex', vendor: 'OpenAI', install: 'npm install -g @openai/codex', signIn: 'Run `codex` and choose “Sign in with ChatGPT” (or use an OpenAI API key).',
    models: [['', 'default'], ['gpt-6.2-sol', 'gpt-6.2-sol'], ['gpt-6.1-sol', 'gpt-6.1-sol']],
    efforts: false, transcript: false,
    signedIn: () => exists(path.join(process.env.CODEX_HOME || path.join(home, '.codex'), 'auth.json')) || !!process.env.OPENAI_API_KEY || null,
    // Codex can't take a session id up front; after the first run a worker resumes the latest session in its folder.
    args(m, ctx) {
      let a = '--ask-for-approval on-request --sandbox workspace-write --add-dir ' + q(ctx.busDir) + ' --cd ' + q(ctx.cwd);
      if (safeModel(m.model)) a = '--model ' + m.model + ' ' + a;
      return ctx.resumed ? a + ' resume --last' : a;
    },
    busy: /esc to interrupt|to interrupt\)|Working \(/i,
    needs: /Allow command\?|Approve\?|Yes, proceed|Do you want to|\(y\/n\)|\[y\/N\]|Press Enter to|Enter to confirm/i,
    idle: /\? for shortcuts|context left|describe a task/i,
  },
  gemini: {
    label: 'Gemini CLI', vendor: 'Google', install: 'npm install -g @google/gemini-cli', signIn: 'Run `gemini` and pick “Use Gemini API key” or “Vertex AI” (personal Google subscriptions moved to Antigravity CLI).',
    models: [['', 'default'], ['gemini-3.5-flash', 'gemini-3.5-flash'], ['gemini-3.1-pro-preview', 'gemini-3.1-pro'], ['gemini-2.5-pro', 'gemini-2.5-pro'], ['gemini-2.5-flash', 'gemini-2.5-flash']],
    efforts: false, transcript: false,
    signedIn: () => !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GOOGLE_APPLICATION_CREDENTIALS) || null, // Google login has no documented marker file
    args(m, ctx) {
      let a = '--approval-mode default --include-directories ' + q(ctx.busDir);
      if (safeModel(m.model)) a = '--model ' + m.model + ' ' + a;
      return ctx.resumed ? a + ' --resume latest' : a;
    },
    busy: /esc to cancel|esc to interrupt/i,
    needs: /Allow execution|Allow once|Action Required|Do you want to|Yes, allow|\(y\/n\)/i,
    idle: /\? for shortcuts|Type your message/i,
  },
  agy: {
    label: 'Antigravity', vendor: 'Google',
    install: process.platform === 'win32' ? 'irm https://antigravity.google/cli/install.ps1 | iex' : 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    signIn: 'Run `agy` and sign in with your Google account (or configure a Gemini API key in `~/.gemini/antigravity-cli/settings.json`).',
    models: [
      ['', 'default'],
      ['gemini-pro-orchestrator-neon', 'Orchestrator (Neon)'],
      ['gemini-pro-orchestrator', 'Orchestrator (Carbon)'],
      ['gemini-4-neon-high', 'Gemini 4 Neon (High)'],
      ['gemini-4-neon-medium', 'Gemini 4 Neon (Medium)'],
      ['gemini-4-carbon-high', 'Gemini 4 Carbon (High)'],
      ['gemini-4-hydrogen-high', 'Gemini 4 Hydrogen (High)'],
      ['claude-opus-5-5-high', 'Claude Opus 5.5 (High)'],
      ['claude-sonnet-5-5-high', 'Claude Sonnet 5.5 (High)'],
    ],
    efforts: false, transcript: false,
    signedIn: () => exists(path.join(home, '.gemini', 'jetski-standalone-oauth-token')) || null,
    // Antigravity resumes the latest conversation in the workspace via --continue (starts fresh if none exists).
    args(m, ctx) {
      let a = '--add-dir ' + q(ctx.busDir);
      if (safeModel(m.model)) a = '--model ' + m.model + ' ' + a;
      return ctx.resumed ? a + ' --continue' : a;
    },
    busy: /esc to interrupt|esc to cancel|to interrupt\)|Thinking…|Thinking\.\.\./i,
    needs: /Do you trust|trust this folder|Accept this file edit|Allow creation|Allow command|Approve\?|Yes, I trust|Yes, allow|Yes, accept|\(y\/n\)|\[y\/N\]|enter Confirm|Enter to confirm/i,
    idle: /\? for shortcuts|shift\+tab to cycle|Type your message|Ask anything/i,
  },
};

// How each agent can be signed in: its own subscription login, or an API key kept (encrypted) by Asterris.
AGENTS.claude.auths = [['subscription', 'Claude subscription', ''], ['api', 'Anthropic API key', 'anthropic'], ['openrouter', 'OpenRouter key', 'openrouter']];
AGENTS.codex.auths = [['subscription', 'ChatGPT subscription', ''], ['api', 'OpenAI API key', 'openai']];
AGENTS.gemini.auths = [['subscription', 'Google login', ''], ['api', 'Gemini API key', 'gemini']];
AGENTS.agy.auths = [['subscription', 'Google account', '']];

// Environment for a worker's auth mode. Returns { env, pre } where pre is an optional command run before the agent.
// Subscription mode removes stray API-key variables so the user's choice is what's actually used.
function authEnv(agentId, m, keys, home) {
  const mode = m.auth || 'subscription', env = {}, unset = [];
  let pre = '';
  if (agentId === 'claude') {
    unset.push('ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL');
    if (mode === 'api') env.ANTHROPIC_API_KEY = keys.get('anthropic'); // Claude Code asks once to approve the key over the subscription
    if (mode === 'openrouter') { // per OpenRouter's Claude Code guide
      env.ANTHROPIC_BASE_URL = 'https://openrouter.ai/api'; env.ANTHROPIC_AUTH_TOKEN = keys.get('openrouter'); env.ANTHROPIC_API_KEY = '';
      env.ANTHROPIC_DEFAULT_FABLE_MODEL = '~anthropic/claude-fable-latest[1m]'; env.ANTHROPIC_DEFAULT_OPUS_MODEL = '~anthropic/claude-opus-latest[1m]';
      env.ANTHROPIC_DEFAULT_SONNET_MODEL = '~anthropic/claude-sonnet-latest[1m]'; env.ANTHROPIC_DEFAULT_HAIKU_MODEL = '~anthropic/claude-haiku-latest';
    }
  } else if (agentId === 'codex') {
    unset.push('OPENAI_API_KEY');
    if (mode === 'api') {
      // keep API-key mode separate from the user's ChatGPT login: its own CODEX_HOME, logged in with the key once
      const ch = path.join(home, 'codex-apikey'); try { fs.mkdirSync(ch, { recursive: true }); } catch {}
      env.CODEX_HOME = ch; env.OPENAI_API_KEY = keys.get('openai');
      if (!exists(path.join(ch, 'auth.json'))) pre = process.platform === 'win32' ? "$env:OPENAI_API_KEY | & 'codex' login --with-api-key *> $null; " : 'printenv OPENAI_API_KEY | codex login --with-api-key >/dev/null 2>&1; ';
    }
  } else if (agentId === 'gemini') {
    unset.push('GEMINI_API_KEY');
    if (mode === 'api') env.GEMINI_API_KEY = keys.get('gemini');
  }
  return { env, unset, pre };
}

// commands that may be installed but that Asterris can't drive yet (shown in the scan so users know)
const KNOWN_OTHERS = { aider: 'Aider', opencode: 'opencode', 'cursor-agent': 'Cursor CLI', qwen: 'Qwen Code', copilot: 'GitHub Copilot CLI' };

function version(cmd) {
  return new Promise((res) => {
    // only plain command names / paths (no shell metacharacters); a shell is used so Windows finds npm's .cmd shims
    if (!/^[\w.\-\\/: ]+$/.test(String(cmd || ''))) return res(null);
    let line = /\s/.test(cmd) ? `"${cmd}" --version` : `${cmd} --version`;
    // macOS/Linux apps opened from the Dock don't get the terminal's PATH: ask the user's login shell instead
    if (process.platform !== 'win32') line = `"${process.env.SHELL || '/bin/zsh'}" -lc '${line.replace(/'/g, '')}'`;
    require('child_process').exec(line, { timeout: 15000, windowsHide: true }, (e, out, err) => {
      const t = String(out || err || '').trim().split('\n')[0];
      res(e && !t ? null : e && /not recognized|not found|No such file/i.test(t) ? null : t || null);
    });
  });
}

function agyModels(cmd) {
  return new Promise((res) => {
    if (!/^[\w.\-\\/: ]+$/.test(String(cmd || ''))) return res(null);
    let line = /\s/.test(cmd) ? `"${cmd}" models` : `${cmd} models`;
    if (process.platform !== 'win32') line = `"${process.env.SHELL || '/bin/zsh'}" -lc '${line.replace(/'/g, '')}'`;
    require('child_process').exec(line, { timeout: 15000, windowsHide: true }, (e, out) => {
      if (e || !out) return res(null);
      const rows = [];
      for (const raw of String(out).replace(/\r/g, '\n').split('\n')) {
        const m = /^([\w.\[\]:-]+)\t(.+)$/.exec(raw.trim());
        if (m) rows.push([m[1], m[2].trim()]);
      }
      res(rows.length ? [['', 'default'], ...rows] : null);
    });
  });
}

async function scan(settings) {
  const cmdOf = (id) => (id === 'claude' ? (settings && settings.claudeCommand) || 'claude' : (settings && settings[id + 'Command']) || id);
  const rows = await Promise.all(Object.keys(AGENTS).map(async (id) => {
    const a = AGENTS[id], cmd = cmdOf(id), v = await version(cmd);
    const models = id === 'agy' && v ? ((await agyModels(cmd)) || a.models) : a.models;
    return { id, label: a.label, vendor: a.vendor, installed: !!v, version: v || '', signedIn: v ? a.signedIn() : null, install: a.install, signIn: a.signIn, models, efforts: a.efforts, chat: a.transcript, command: cmd, auths: a.auths };
  }));
  const others = (await Promise.all(Object.keys(KNOWN_OTHERS).map(async (c) => ((await version(c)) ? { command: c, label: KNOWN_OTHERS[c] } : null)))).filter(Boolean);
  return { at: Date.now(), agents: rows, others };
}

module.exports = { AGENTS, scan, q, authEnv };
