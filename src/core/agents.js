// Asterris agent registry: every coding-agent CLI Asterris can run in a worker (and use for the canvas assistant),
// how to install it, find it, tell whether it's signed in, launch / resume it, read its screen, and call it one-shot.
// Each CLI uses its own sign-in (subscription or API key); API keys saved in Asterris are only passed as env variables.
// Part of the Asterris desktop app backend (runs in the Electron main process). Works on Windows and macOS.
//
// Researched 2026-11-29 from each tool's docs, changelogs, source and shipped builds; the on-screen texts for Claude Code,
// Codex and Gemini CLI were also checked live. When a CLI changes, update its entry here: nothing else is agent-specific.
const fs = require('fs'), path = require('path');
const D = require('./detect');

const { home, isWin } = D;
const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };
const readSmall = (p) => { try { const st = fs.statSync(p); return st.size < 8e6 ? fs.readFileSync(p, 'utf8') : ''; } catch { return ''; } };
// quote one argument for the worker's shell (PowerShell on Windows, the user's POSIX shell on macOS)
const q = (s) => (isWin ? `'${String(s).replace(/'/g, "''")}'` : `'${String(s).replace(/'/g, "'\\''")}'`);
const safeModel = (m) => (/^[\w.\[\]:\/~@+-]+$/.test(m || '') ? m : '');
const H = (...p) => path.join(home, ...p);
const join = (a) => a.filter(Boolean).join(' ');
const withModel = (m, flag) => (safeModel(m.model) ? `${flag || '--model'} ${m.model}` : '');
// the folders connected to the worker on the canvas, as repeated "--add-dir <path>" style flags (ro: include read-only ones too)
const dirs = (ctx, flag, ro) => [].concat(ctx.rw || [], ro ? ctx.ro || [] : []).map((d) => flag + ' ' + q(d)).join(' ');

// The worker's effort level as a launch flag, only for a level this CLI takes. Not in safe mode (the CLI refused newer flags).
const effortOf = (id, m, ctx) => (!(ctx && ctx.safe) && AGENTS[id].effortValues.includes(m.effort) ? m.effort : '');
const withEffort = (id, m, ctx, flag) => (effortOf(id, m, ctx) ? flag + effortOf(id, m, ctx) : '');
// What a new worker starts with. autoDefault is only set where auto mode keeps a check on risky actions (never a
// skip-all-permissions mode such as Gemini's yolo); those still need the user to switch the worker's toggle on.
const newEffort = (id) => (AGENTS[id] && AGENTS[id].effortValues.includes('medium') ? 'medium' : '');
const newAutoMode = (id) => !!(AGENTS[id] && AGENTS[id].autoDefault);

// Screen patterns shared by most terminal agents (each agent can override). Matched against the bottom of the screen.
const P = {
  busy: /esc to (interrupt|cancel|stop)|ctrl\+c to (interrupt|cancel|stop)|to interrupt\)|press esc to (stop|cancel|interrupt)|esc interrupt/i,
  needs: /Allow (once|always|command|execution|this|tool)|Do you want to (proceed|run|allow|make|create|apply|execute)|Approve\b|\(y\/n\)|\[y\/N\]|\[Y\/n\]|Yes, proceed|Enter to confirm|Press Enter to|Waiting for (your )?approval|requires approval|Permission required|Run this command\?/i,
  idle: /\? for shortcuts|Type your message|for help|context left|Ask (anything|me anything|Codex)|What would you like|\/help for|send a message|for commands/i,
  // the CLI refused its arguments (older version) or couldn't find the session to resume: retry with plain args
  argError: /Unknown (argument|option)s?:|unexpected argument|unrecognized (option|argument)|unknown (flag|option)|invalid value .* for|No previous sessions found|Invalid session identifier|No (saved )?session(s)? (found|to resume)|session( \S+)? not found|Could not find session|argument\s+'[^']*'\s+is\s+invalid|Invalid\s+values:|flags?\s+provided\s+but\s+not\s+defined/i,
};

function def(id, o) {
  return Object.assign({
    id, cmd: id, alt: [], altMatch: null, platforms: null, popular: false, blurb: '', docs: '', install: {}, signIn: 'It asks you to sign in the first time a worker starts.',
    models: [['', 'default']], effortValues: [], autoMode: false, autoDefault: false, transcript: false, sessionIdUpFront: false, hasSession: null, findSession: null,
    auths: [['subscription', 'Own sign-in', '']], authFiles: () => [], authEnv: [], authCmd: null,
    busy: P.busy, needs: P.needs, idle: P.idle, needsFirst: false, argError: P.argError, versionArg: '--version',
    voice: null, // { toggle: keys that start/stop its voice dictation, setup?: typed once per run first }
    args: () => '', headless: null, launchEnv: null, outdated: null, outdatedNote: '',
    // how folder access is enforced: 'sandbox' = the OS blocks writes outside its folders; 'rules' = the agent's own permission
    // rules keep it to its folders and it asks before anything else; 'none' = Asterris can only tell it which folders to use
    confine: 'none',
  }, o);
}
const textOut = (out) => D.stripAnsi(out).trim();
// the answer is in the last "result" line of an event stream
function streamResult(out) {
  for (const line of String(out || '').split(/\r?\n/).reverse()) {
    let j; try { j = line[0] === '{' ? JSON.parse(line) : null; } catch { continue; }
    if (j && j.type === 'result') { if (j.is_error) throw new Error(String(j.result || j.subtype || 'error').slice(0, 300)); return j.result || ''; }
  }
  return '';
}
const jsonField = (field) => (out) => { const j = jsonIn(out); if (!j) return textOut(out); if (j.error) throw new Error(String(j.error.message || j.error)); if (j.is_error) throw new Error(String(j[field] || 'error')); return j[field] != null ? j[field] : textOut(out); };

const AGENTS = {
  // ---------------- Anthropic ----------------
  claude: def('claude', {
    label: 'Claude Code', vendor: 'Anthropic', popular: true, docs: 'https://code.claude.com/docs/en/overview',
    blurb: 'Anthropic’s agentic coding CLI. Claude subscription or API key.',
    install: { win: 'irm https://claude.ai/install.ps1 | iex', mac: 'curl -fsSL https://claude.ai/install.sh | bash', npm: '@anthropic-ai/claude-code' },
    signIn: 'Log in with your Claude subscription the first time a worker starts, or pick an Anthropic API key in its sign-in menu.',
    models: [['', 'default'], ['fable', 'Fable'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku'], ['opusplan', 'Opus plan']],
    effortValues: ['low', 'medium', 'high', 'xhigh', 'max'], autoMode: true, autoDefault: true, transcript: true, sessionIdUpFront: true, confine: 'rules',
    // credentials: ~/.claude/.credentials.json on Windows/Linux, the Keychain on macOS (then ~/.claude.json records the account)
    authFiles: () => { const dir = process.env.CLAUDE_CONFIG_DIR || H('.claude'); return [path.join(dir, '.credentials.json'), { p: process.env.CLAUDE_CONFIG_DIR ? path.join(dir, '.claude.json') : H('.claude.json'), has: '"oauthAccount"' }]; },
    authEnv: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX'],
    hasSession: (m, core) => core.sessionExists(m.sessionId),
    // Claude can be given a session id up front, so a worker always resumes its own conversation.
    args(m, ctx) {
      // edits inside its own folders need no approval; anything outside them still asks; read-only folders are denied edits (policy file)
      let a = (ctx.resumed ? '--resume ' : '--session-id ') + m.sessionId + ' --add-dir ' + q(ctx.busDir) + ' ' + join([dirs(ctx, '--add-dir', true), '--permission-mode ' + (ctx.auto && !ctx.safe ? 'auto' : 'acceptEdits'), ctx.policy ? '--settings ' + q(ctx.policy) : '']);
      if (safeModel(m.model)) a += ' --model ' + m.model;
      a += withEffort('claude', m, ctx, ' --effort ');
      return a;
    },
    // /voice tap (claude.ai sign-in only, not API keys): Space starts when the prompt is empty, Space again stops, and 3+ words are sent
    voice: { toggle: ' ', setup: '/voice tap\r' },
    busy: /esc to interrupt|to interrupt\)/i,
    needs: /Enter to confirm|Esc to cancel|Do you want to|trust this folder|Do you trust|Yes, proceed|Press Enter|to select ·|Esc to exit/i,
    idle: /\? for shortcuts|shift\+tab to cycle|bypass permissions on|accept edits on|plan mode on|auto mode on|manual mode on|for shortcuts/i,
    headless: {
      defaultModel: 'sonnet', systemFile: true, // instructions go in --system-prompt-file; everything else in the prompt on stdin
      args: (o) => ['-p', '--output-format', 'json', '--model', o.model || 'sonnet', '--tools', '', '--no-session-persistence', '--strict-mcp-config', '--system-prompt-file', o.systemFile],
      parse: jsonField('result'),
      // reading a half-typed message while the user writes: the smallest model, least effort, no thinking, no user settings or hooks
      peek: {
        env: { MAX_THINKING_TOKENS: '0' },
        args: (o) => ['-p', '--output-format', 'json', '--model', 'haiku', '--effort', 'low', ...(o.simple ? [] : ['--setting-sources', '']), '--tools', '', '--no-session-persistence', '--strict-mcp-config', '--system-prompt-file', o.systemFile],
      },
      // pictures and PDFs go in with the request as content blocks (an event stream in and out); tools stay off
      media: {
        args: (o) => ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', o.model || 'sonnet', '--tools', '', '--no-session-persistence', '--strict-mcp-config', '--system-prompt-file', o.systemFile],
        input: (prompt, files) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }, ...files.map((f) => ({ type: f.kind === 'pdf' ? 'document' : 'image', source: { type: 'base64', media_type: f.mime, data: f.data } }))] } }) + '\n',
        parse: streamResult,
      },
    },
  }),

  // ---------------- OpenAI ----------------
  codex: def('codex', {
    label: 'Codex', vendor: 'OpenAI', popular: true, docs: 'https://developers.openai.com/codex/cli',
    blurb: 'OpenAI’s coding agent. ChatGPT plan or OpenAI API key.',
    install: { win: 'irm https://chatgpt.com/codex/install.ps1 | iex', mac: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh', npm: '@openai/codex' },
    signIn: 'Choose “Sign in with ChatGPT” the first time a worker starts, or pick an OpenAI API key in its sign-in menu.',
    models: [['', 'default'], ['gpt-6.2-sol', 'gpt-6.2-sol'], ['gpt-6.2-astra', 'gpt-6.2-astra'], ['gpt-6.1-sol', 'gpt-6.1-sol'], ['gpt-6.1-terra', 'gpt-6.1-terra'], ['gpt-6-astra', 'gpt-6-astra'], ['gpt-6-luna', 'gpt-6-luna']],
    authFiles: () => [path.join(process.env.CODEX_HOME || H('.codex'), 'auth.json')], authEnv: ['OPENAI_API_KEY'], confine: 'sandbox', autoMode: true, autoDefault: true, effortValues: ['low', 'medium', 'high', 'xhigh'],
    // Codex can't take a session id up front. After the first run Asterris finds this worker's own conversation in
    // Codex's session files (so two Codex workers in one folder keep separate conversations); otherwise --last.
    findSession: (m, claimed, ctx) => codexFindSession(m, claimed, m.auth === 'api' ? codexApiHome(ctx.home) : process.env.CODEX_HOME || H('.codex')),
    args(m, ctx) {
      const a = join([withModel(m), '--ask-for-approval on-request --sandbox workspace-write', ctx.auto && !ctx.safe ? '-c approvals_reviewer=auto_review' : '', withEffort('codex', m, ctx, '-c model_reasoning_effort='), ctx.safe ? '' : '--add-dir ' + q(ctx.busDir), ctx.safe ? '' : dirs(ctx, '--add-dir'), '--cd ' + q(ctx.cwd)]);
      if (!ctx.resumed) return a;
      return a + (m.agentSessionId && !ctx.safe ? ' resume ' + m.agentSessionId : ' resume --last');
    },
    busy: /esc to interrupt|to interrupt\)|Working \(|Setting up sandbox/i,
    needs: /Would you like to (run|make|approve)|approve network access|Allow command\?|Approve\?|Yes, proceed|Do you want to|\(y\/n\)|\[y\/N\]|Press Enter to|Enter to confirm|enter select · esc/i,
    idle: /\? for shortcuts|context left|describe a task|Ask Codex to do anything/i,
    argError: new RegExp(P.argError.source + '|do not allow additional writable roots|Error adding directories', 'i'),
    headless: {
      outFile: true,
      args: (o) => ['exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '--color', 'never', ...(o.model ? ['--model', o.model] : []), '--output-last-message', o.outFile, '-'],
      safeArgs: (o) => ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', ...(o.model ? ['--model', o.model] : []), '-'],
      parse: (out, file) => { const t = file ? readSmall(file).trim() : ''; return t || textOut(out); },
    },
  }),

  // ---------------- Google ----------------
  agy: def('agy', {
    label: 'Antigravity CLI', vendor: 'Google', popular: true, docs: 'https://antigravity.google/docs/cli/reference',
    blurb: 'Google’s agent CLI for Gemini 4. Google account (incl. AI Pro / Ultra) or Gemini API key.',
    install: { win: 'irm https://antigravity.google/cli/install.ps1 | iex', mac: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' },
    signIn: 'Sign in with your Google account in the browser the first time a worker starts. (Its login is kept in the system keychain.)',
    models: [['', 'default'], ['gemini-4-neon', 'Gemini 4 Neon'], ['gemini-4-hydrogen', 'Gemini 4 Hydrogen'], ['gemini-4-argon', 'Gemini 4 Argon'], ['gemini-4-carbon', 'Gemini 4 Carbon'], ['gemini-3.8-flash', 'Gemini 3.8 Flash'], ['claude-opus-5-5', 'Claude Opus 5.5'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5']],
    args: (m, ctx) => join([withModel(m), withEffort('agy', m, ctx, '--effort '), ctx.auto && !ctx.safe ? '--mode auto' : '', ctx.safe ? '' : '--add-dir ' + q(ctx.busDir), ctx.safe ? '' : dirs(ctx, '--add-dir', true), ctx.resumed ? '-c' : '']), confine: 'rules',
    effortValues: ['low', 'medium', 'high', 'xhigh', 'max'], autoMode: true, autoDefault: true,
    voice: { toggle: '\x1b[15~' }, // F5 starts and stops its own recording; the text lands in its prompt
    busy: /esc to cancel|Thinking\.\.\. ?\d|Running command\.\.\./i,
    needs: /Run this command\?|Accept this file edit\?|Allow creation of this file\?|Allow access to this URL\?|Allow calling this tool\?|\(y\/n\)/i,
    idle: /\? for shortcuts|shift\+tab to cycle/i,
    headless: { promptArg: true, args: (o) => ['-p', o.prompt, '--output-format', 'json', ...(o.model ? ['--model', o.model] : [])], parse: jsonField('response') },
  }),
  gemini: def('gemini', {
    confine: 'rules', autoMode: true, label: 'Gemini CLI', vendor: 'Google', popular: true, docs: 'https://geminicli.com/docs/',
    blurb: 'Google’s open-source agent, now for Gemini API keys, Vertex AI and Code Assist Standard/Enterprise.',
    install: { npm: '@google/gemini-cli', mac: 'brew install gemini-cli', macNeeds: 'brew' },
    signIn: 'Use a Gemini API key or Vertex AI. (Since June 2026 personal Google accounts and AI Pro / Ultra use Antigravity CLI instead.)',
    models: [['', 'default'], ['auto', 'auto'], ['pro', 'pro'], ['flash', 'flash'], ['gemini-3.8-flash', 'gemini-3.8-flash'], ['gemini-3.5-flash', 'gemini-3.5-flash'], ['gemini-3.1-pro-preview', 'gemini-3.1-pro'], ['gemini-2.5-pro', 'gemini-2.5-pro']],
    authFiles: () => [path.join(process.env.GEMINI_CLI_HOME || home, '.gemini', 'oauth_creds.json')], authEnv: ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_GENAI_USE_VERTEXAI'],
    // Gemini CLI takes a session id up front (--session-id) and resumes it by id (--resume <uuid>), like Claude Code.
    // Its chats are saved as ~/.gemini/tmp/<project>/chats/session-<time>-<id>.json(l)
    sessionIdUpFront: true,
    hasSession: (m) => {
      const base = path.join(process.env.GEMINI_CLI_HOME || home, '.gemini', 'tmp'), short = String(m.sessionId || '').slice(0, 8); if (!short) return false;
      try { for (const d of fs.readdirSync(base)) { try { if (fs.readdirSync(path.join(base, d, 'chats')).some((f) => f.startsWith('session-') && f.includes(short))) return true; } catch {} } } catch {}
      return false;
    },
    args(m, ctx) {
      const a = [withModel(m), '--approval-mode ' + (ctx.auto ? 'yolo' : 'default'), '--include-directories ' + q(ctx.busDir), dirs(ctx, '--include-directories', true)];
      if (ctx.safe) { if (ctx.resumed) a.push('--resume latest'); } // older versions: no --session-id / --skip-trust
      else { if (ctx.autoTrust) a.push('--skip-trust'); a.push((ctx.resumed ? '--resume ' : '--session-id ') + m.sessionId); }
      return join(a);
    },
    busy: /esc to cancel|esc to interrupt/i,
    needs: /Allow execution|Allow once|Apply this change\?|Action Required|Do you want to|Yes, allow|\(y\/n\)|Use Enter to select/i,
    idle: /Type your message/i, // "? for shortcuts" also shows while it loads
    headless: {
      args: (o) => ['--prompt', 'Answer the request above.', '--output-format', 'json', '--approval-mode', 'plan', '--skip-trust', ...(o.model ? ['--model', o.model] : [])],
      safeArgs: (o) => ['--prompt', 'Answer the request above.', '--output-format', 'json', ...(o.model ? ['--model', o.model] : [])],
      parse: jsonField('response'),
    },
  }),

  // ---------------- GitHub / Microsoft ----------------
  copilot: def('copilot', {
    confine: 'rules', effortValues: ['low', 'medium', 'high', 'xhigh', 'max'], label: 'GitHub Copilot CLI', vendor: 'GitHub', popular: true, docs: 'https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli',
    blurb: 'GitHub’s coding agent. Copilot plan; Claude, GPT and Gemini models.',
    install: { win: 'winget install --id GitHub.Copilot -e --accept-source-agreements --accept-package-agreements', winNeeds: 'winget', mac: 'curl -fsSL https://gh.io/copilot-install | bash', npm: '@github/copilot' },
    signIn: 'Type /login in a worker (or run “copilot login”) to sign in with GitHub.',
    authEnv: ['COPILOT_GITHUB_TOKEN'], // its login is kept in the system keychain
    models: [['', 'default'], ['auto', 'auto'], ['claude-sonnet-5.5', 'Claude Sonnet 5.5'], ['claude-opus-5.5', 'Claude Opus 5.5'], ['claude-haiku-5.5', 'Claude Haiku 5.5'], ['gpt-6.2-sol', 'GPT-6.2 Sol'], ['gpt-6.2-astra', 'GPT-6.2 Astra'], ['gpt-6.1-sol', 'GPT-6.1 Sol'], ['gemini-4-hydrogen', 'Gemini 4 Hydrogen'], ['gemini-3.8-flash', 'Gemini 3.8 Flash']],
    sessionIdUpFront: true, // --session-id <uuid>, then --resume=<uuid>; sessions live in ~/.copilot/session-state/<id>/
    hasSession: (m) => exists(path.join(process.env.COPILOT_HOME || H('.copilot'), 'session-state', String(m.sessionId || 'x'))),
    args(m, ctx) {
      if (ctx.safe) return join([withModel(m), ctx.resumed ? '--continue' : '']);
      return join([withModel(m), withEffort('copilot', m, ctx, '--effort='), '--add-dir ' + q(ctx.busDir), dirs(ctx, '--add-dir', true), ctx.resumed ? '--resume=' + m.sessionId : '--session-id ' + m.sessionId]);
    },
    needsFirst: true, // "Esc to cancel" shows both while working and in approval menus
    busy: /\(Esc to cancel\)|Esc to cancel\)/i,
    needs: /Do you want to (run|allow|edit|make|create|use)|↑↓ to navigate|Enter to select/i,
    idle: /\? for shortcuts|Type @ to mention/i,
    headless: { promptArg: true, args: (o) => ['-p', o.prompt, '-s', '--no-ask-user', '--no-custom-instructions', ...(o.model ? ['--model', o.model] : [])], parse: textOut },
  }),

  // ---------------- Cursor ----------------
  cursor: def('cursor', {
    label: 'Cursor CLI', vendor: 'Cursor', cmd: 'cursor-agent', alt: ['agent'], altMatch: /20\d\d\.\d{1,2}\.\d{1,2}|cursor/i, popular: true, docs: 'https://cursor.com/docs/cli/overview',
    blurb: 'Cursor’s agent in the terminal. Cursor plan; Composer, Claude, GPT, Gemini and Grok models.',
    install: { win: "irm 'https://cursor.com/install?win32=true' | iex", mac: 'curl https://cursor.com/install -fsS | bash' },
    signIn: 'Run “cursor-agent login” or sign in when a worker first starts (or set CURSOR_API_KEY).',
    authEnv: ['CURSOR_API_KEY'],
    models: [['', 'default'], ['auto', 'auto'], ['composer-2.5', 'Composer 2.5'], ['composer-2.5-fast', 'Composer 2.5 fast']],
    args: (m, ctx) => join([withModel(m), ctx.resumed ? '--continue' : '']),
    busy: /ctrl\+c to stop/i,
    needs: /Run this command\?|Write to this file\?|Delete this file\?|Proceed with this edit\?|Waiting for approval|Run \(once\)|Trust this workspace/i,
    idle: /Plan, search, build anything|Add a follow-up/i,
    headless: { promptArg: true, args: (o) => ['-p', o.prompt, '--output-format', 'json', '--mode', 'ask', '--trust', ...(o.model ? ['--model', o.model] : [])], parse: jsonField('result') },
  }),

  // ---------------- xAI ----------------
  grok: def('grok', {
    confine: 'rules', effortValues: ['low', 'medium', 'high', 'xhigh'], autoMode: true, autoDefault: true, label: 'Grok Build', vendor: 'xAI', docs: 'https://docs.x.ai/build/overview',
    blurb: 'xAI’s open-source coding agent. SuperGrok / X account or xAI API key.',
    install: { win: 'irm https://x.ai/cli/install.ps1 | iex', mac: 'curl -fsSL https://x.ai/cli/install.sh | bash' },
    signIn: 'Run “grok login” or sign in when a worker first starts (or set XAI_API_KEY).',
    authFiles: () => [path.join(process.env.GROK_HOME || H('.grok'), 'auth.json')], authEnv: ['XAI_API_KEY'],
    sessionIdUpFront: true, // -s/--session-id <uuid> starts a new session with our id; -r <id> resumes it
    args(m, ctx) {
      if (ctx.safe) return join([withModel(m, '-m'), ctx.resumed ? '--continue' : '']);
      return join([withModel(m, '-m'), withEffort('grok', m, ctx, '--effort '), '--permission-mode ' + (ctx.auto ? 'auto' : 'default'), ctx.resumed ? '--resume ' + m.sessionId : '--session-id ' + m.sessionId]);
    },
    busy: /\[stop\]|Thinking…|Responding…|Running…|Compacting…|Waiting for response…/,
    needs: /Allow once|Always allow this command|\bReject\b/,
    headless: { promptFile: true, args: (o) => ['--prompt-file', o.promptFile, '--output-format', 'json', '--permission-mode', 'plan', ...(o.model ? ['-m', o.model] : [])], parse: jsonField('text') },
  }),

  // ---------------- Amp ----------------
  amp: def('amp', {
    label: 'Amp', vendor: 'Amp', docs: 'https://ampcode.com/manual',
    blurb: 'Amp’s coding agent. Amp account; conversations (threads) are stored on Amp’s servers.',
    install: { win: 'irm https://ampcode.com/install.ps1 | iex', mac: 'curl -fsSL https://ampcode.com/install.sh | bash', npm: '@sourcegraph/amp' },
    signIn: 'Run “amp login” or sign in when a worker first starts (or set AMP_API_KEY).',
    authEnv: ['AMP_API_KEY'], authFiles: () => (isWin ? [] : [H('.local', 'share', 'amp', 'secrets.json')]),
    versionArg: 'version',
    models: [['', 'default'], ['anthropic/claude-opus-5-5', 'Claude Opus 5.5'], ['openai/gpt-6-astra', 'GPT-6 Astra']],
    // Amp runs tools without asking unless you add "ask" rules (amp permissions add ask ...)
    effortValues: ['low', 'medium', 'high', 'xhigh', 'max'],
    args: (m, ctx) => (ctx.resumed && !ctx.safe ? 'threads continue --last' : join([withModel(m), safeModel(m.model) ? withEffort('amp', m, ctx, '--effort ') : ''])),
    needsFirst: true, // "Waiting for Approval" vs the "Waiting" busy label
    busy: /\b(Thinking|Streaming|Running Tools)\b/, needs: /Waiting for Approval/i, idle: /\? for shortcuts|ctrl\+o for commands/i,
    headless: { args: (o) => ['-x', ...(o.model ? ['--model', o.model] : [])], parse: textOut },
  }),

  // ---------------- Factory ----------------
  droid: def('droid', {
    label: 'Droid', vendor: 'Factory', docs: 'https://docs.factory.ai/cli/getting-started/quickstart',
    blurb: 'Factory’s coding agent, with models from several providers.',
    install: { win: 'irm https://app.factory.ai/cli/windows | iex', mac: 'curl -fsSL https://app.factory.ai/cli | sh', npm: 'droid' },
    signIn: 'It opens a browser sign-in the first time a worker starts (or set FACTORY_API_KEY).',
    authFiles: () => [H('.factory', 'auth.v2.file'), H('.factory', 'auth.v2.keyring')], authEnv: ['FACTORY_API_KEY'],
    models: [['', 'default'], ['claude-opus-5-5', 'Claude Opus 5.5'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5'], ['gpt-6.2-sol', 'GPT-6.2 Sol']],
    args: (m, ctx) => join([withModel(m), ctx.resumed && !ctx.safe ? '--resume' : '']),
    busy: /Thinking\.\.\.|Streaming\.\.\.|Invoking tools\.\.\.|Executing\.\.\./,
    needs: /Waiting for tool confirmation|Yes, allow|Enter to confirm, Esc to deny|ASK USER/i,
    headless: { args: (o) => ['exec', '-o', 'json', ...(o.model ? ['-m', o.model] : [])], parse: jsonField('result') }, // read-only by default
  }),

  // ---------------- Augment ----------------
  auggie: def('auggie', {
    label: 'Auggie', vendor: 'Augment Code', docs: 'https://docs.augmentcode.com/cli/overview',
    blurb: 'Augment’s coding agent with its codebase context engine.',
    install: { npm: '@augmentcode/auggie' },
    signIn: 'Run “auggie auth login” once (a worker shows the sign-in the first time it starts).',
    authFiles: () => [path.join(process.env.AUGMENT_CACHE_DIR || H('.augment'), 'session.json')], authEnv: ['AUGMENT_SESSION_AUTH'],
    effortValues: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'],
    args: (m, ctx) => join([withModel(m), withEffort('auggie', m, ctx, '--thinking '), ctx.safe ? '' : '--add-workspace ' + q(ctx.busDir), ctx.safe ? '' : dirs(ctx, '--add-workspace', true), ctx.resumed ? '--continue' : '']),
    busy: /escape to interrupt|Working\.\.\./i,
    needs: /requires approval|\bAllow\?/i,
    headless: { args: (o) => ['-p', '--no-tools', '--no-session', ...(o.model ? ['--model', o.model] : [])], safeArgs: (o) => ['-p', ...(o.model ? ['--model', o.model] : [])], parse: textOut },
  }),

  // ---------------- AWS ----------------
  kiro: def('kiro', {
    label: 'Kiro CLI', vendor: 'AWS', cmd: 'kiro-cli', docs: 'https://kiro.dev/docs/cli/',
    blurb: 'Amazon’s agent CLI (successor of Amazon Q Developer CLI). Builder ID, IAM Identity Center or Kiro account.',
    install: { win: "irm 'https://cli.kiro.dev/install.ps1' | iex", mac: 'curl -fsSL https://cli.kiro.dev/install | bash' },
    signIn: 'Run “kiro-cli login” (a worker shows the sign-in the first time it starts).',
    authEnv: ['KIRO_API_KEY'], authCmd: ['whoami', '-f', 'json'],
    effortValues: ['low', 'medium', 'high', 'xhigh', 'max'],
    args: (m, ctx) => join(['chat', ctx.safe ? '' : withModel(m), withEffort('kiro', m, ctx, '--effort '), ctx.resumed ? '--resume' : '']),
    needs: /⏸|\bYes\b.*\bTrust\b.*\bNo\b|requires approval|Allow this/i,
    headless: { args: (o) => ['chat', '--no-interactive', ...(o.model ? ['--model', o.model] : [])], parse: textOut },
  }),

  // ---------------- JetBrains ----------------
  junie: def('junie', {
    label: 'Junie', vendor: 'JetBrains', docs: 'https://junie.jetbrains.com/docs/junie-cli.html',
    blurb: 'JetBrains’ coding agent. JetBrains AI plan or your own API keys.',
    install: { win: "iex (irm 'https://junie.jetbrains.com/install.ps1')", mac: 'curl -fsSL https://junie.jetbrains.com/install.sh | bash', npm: '@jetbrains/junie' },
    signIn: 'Sign in on its welcome screen the first time a worker starts (or set JUNIE_API_KEY).',
    authEnv: ['JUNIE_API_KEY'], // its login is kept in the system keychain
    effortValues: ['low', 'medium', 'high', 'xhigh', 'max'],
    args: (m, ctx) => join([ctx.safe ? '' : withModel(m), safeModel(m.model) ? withEffort('junie', m, ctx, '--effort ') : '', ctx.resumed ? '--resume' : '']),
    busy: /esc to stop/i, needs: /Trying to run|Allow once|Always allow|reject with a reason/i, idle: /\bReady\b|Task is finished|Awaiting input/i,
  }),

  // ---------------- Atlassian ----------------
  rovodev: def('rovodev', {
    label: 'Rovo Dev', vendor: 'Atlassian', cmd: 'acli', docs: 'https://support.atlassian.com/rovo/docs/use-rovo-dev-cli/',
    blurb: 'Atlassian’s coding agent, aware of your Jira and Confluence. Atlassian account + API token.',
    install: {
      mac: 'brew tap atlassian/homebrew-acli && brew install acli', macNeeds: 'brew',
      // official Windows download: a single acli.exe; put it in a per-user folder and add that to the user PATH
      win: "$d = Join-Path $env:LOCALAPPDATA 'Programs\\acli'; New-Item -ItemType Directory -Force $d | Out-Null; Invoke-WebRequest -UseBasicParsing -Uri 'https://acli.atlassian.com/windows/latest/acli_windows_amd64/acli.exe' -OutFile (Join-Path $d 'acli.exe'); $p = [Environment]::GetEnvironmentVariable('Path','User'); if (($p -split ';') -notcontains $d) { [Environment]::SetEnvironmentVariable('Path', ($p.TrimEnd(';') + ';' + $d), 'User') }",
    },
    signIn: 'Run “acli rovodev auth login” with your Atlassian email and an API token.',
    authCmd: ['rovodev', 'auth', 'status'],
    args: (m, ctx) => 'rovodev run' + (ctx.resumed && !ctx.safe ? ' --restore' : ''),
  }),

  // ---------------- Cognition ----------------
  devin: def('devin', {
    label: 'Devin CLI', vendor: 'Cognition', docs: 'https://docs.devin.ai/cli/',
    blurb: 'Devin for Terminal (also bundled with Windsurf). Devin / Windsurf account.',
    install: { win: 'irm https://static.devin.ai/cli/setup.ps1 | iex', mac: 'curl -fsSL https://cli.devin.ai/install.sh | bash' },
    signIn: 'Run “devin auth login” or sign in when a worker first starts.',
    authFiles: () => [isWin ? path.join(process.env.APPDATA || H('AppData', 'Roaming'), 'devin', 'credentials.toml') : path.join(process.env.XDG_DATA_HOME || H('.local', 'share'), 'devin', 'credentials.toml')],
    autoMode: true, autoDefault: true,
    args: (m, ctx) => join([withModel(m), ctx.auto && !ctx.safe ? '--permission-mode smart' : '', ctx.resumed ? '-c' : '']), // -c: the latest session in this folder
    headless: { promptArg: true, args: (o) => ['-p', o.prompt, '--respect-workspace-trust', 'false', ...(o.model ? ['--model', o.model] : [])], parse: textOut },
  }),

  // ---------------- open source / older ----------------
  cn: def('cn', {
    label: 'Continue CLI', vendor: 'Continue', docs: 'https://docs.continue.dev/cli/overview',
    blurb: 'Continue’s open-source agent (no longer developed since Cursor acquired Continue).',
    install: { npm: '@continuedev/cli' },
    signIn: 'Run “cn login”, or set up your models in ~/.continue/config.yaml.',
    authFiles: () => [H('.continue', 'auth.json')],
    args: (m, ctx) => join([ctx.safe ? '' : withModel(m), ctx.resumed ? '--resume' : '']),
    busy: /esc to interrupt/i, needs: /Would you like to continue\?|Continue \(tab\)/i,
    headless: { args: (o) => ['-p', '--readonly', '--silent', ...(o.model ? ['--model', o.model] : [])], parse: textOut },
  }),
  openhands: def('openhands', {
    label: 'OpenHands CLI', vendor: 'All Hands AI', platforms: ['darwin', 'linux'], docs: 'https://docs.openhands.dev/openhands/usage/cli/quick-start',
    blurb: 'Open-source agent, bring your own model. No longer actively maintained; on Windows it needs WSL.',
    install: { mac: 'curl -fsSL https://install.openhands.dev/install.sh | sh' },
    signIn: 'Pick a model and API key on first start (saved in ~/.openhands).',
    authFiles: () => [H('.openhands', 'agent_settings.json')],
    versionArg: '-v',
    autoMode: true, autoDefault: true,
    args: (m, ctx) => join([ctx.auto && !ctx.safe ? '--llm-approve' : '', ctx.resumed && !ctx.safe ? '--resume --last' : '']),
    busy: /Working \(|ESC: pause/, needs: /Confirm \d+ action/i,
  }),
  // ---------------- open-source, bring-your-own-model ----------------
  opencode: def('opencode', {
    label: 'opencode', vendor: 'Anomaly', popular: true, docs: 'https://opencode.ai/docs/cli',
    blurb: 'Open-source agent for any model provider (free models built in).',
    install: { mac: 'curl -fsSL https://opencode.ai/v2/install | bash', npm: '@opencode/cli' }, // Windows: npm (its package managers still ship v1)
    signIn: 'Works with its free models right away; type /connect in a worker to add your own provider.',
    authEnv: ['OPENCODE_API_KEY'],
    // v2: -s <id> continues a session or creates it if it doesn't exist (ids start with "ses"), so a worker keeps its own.
    sessionIdUpFront: true, hasSession: (m) => !!m.agentStarted,
    args: (m, ctx) => (ctx.safe ? (ctx.resumed ? '-c' : '') : '-s ses_' + String(m.sessionId).replace(/-/g, '')),
    headless: { args: (o) => ['run', '--format', 'json', '--agent', 'plan', ...(o.model ? ['-m', o.model] : [])], safeArgs: (o) => ['run', ...(o.model ? ['-m', o.model] : [])], parse: ndjsonText((j) => j.type === 'text' && j.part && j.part.text) },
  }),
  kilo: def('kilo', {
    label: 'Kilo Code CLI', vendor: 'Kilo Code', docs: 'https://kilo.ai/docs/cli',
    blurb: 'Open-source agent (opencode-based) with Kilo’s model gateway or your own keys.',
    install: { mac: 'curl -fsSL https://kilo.ai/cli/install | bash', npm: '@kilocode/cli' },
    signIn: 'Run “kilo auth login” or type /connect in a worker.',
    authFiles: () => [H('.local', 'share', 'kilo', 'auth.json')], authEnv: ['KILO_API_KEY'],
    args: (m, ctx) => join([withModel(m, '-m'), ctx.resumed ? '-c' : '']),
    headless: { args: (o) => ['run', '--format', 'json', '--agent', 'ask', ...(o.model ? ['-m', o.model] : [])], parse: ndjsonText((j) => j.type === 'text' && j.part && j.part.text) },
  }),
  crush: def('crush', {
    label: 'Crush', vendor: 'Charm', docs: 'https://github.com/charmbracelet/crush',
    blurb: 'Charm’s glamorous terminal agent, bring your own model.',
    install: { win: 'winget install --id charmbracelet.crush -e --accept-source-agreements --accept-package-agreements', winNeeds: 'winget', mac: 'brew install charmbracelet/tap/crush', macNeeds: 'brew', npm: '@charmland/crush' },
    signIn: 'Pick a provider and paste its API key the first time a worker starts (or run “crush login”).',
    authEnv: ['HYPER_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY'],
    authFiles: () => [{ p: isWin ? path.join(process.env.LOCALAPPDATA || H('AppData', 'Local'), 'crush', 'crush.json') : H('.local', 'share', 'crush', 'crush.json'), has: /api_key|oauth/ }],
    args: (m, ctx) => (ctx.resumed ? '--continue' : ''),
    busy: /esc cancel|esc press again to cancel|Waiting for tool response/i, idle: /Ready[!.?]|Ready for instructions|ctrl\+l models/i,
    // no one-shot mode for the assistant: `crush run` approves every tool automatically
  }),
  qwen: def('qwen', {
    label: 'Qwen Code', vendor: 'Alibaba', docs: 'https://qwenlm.github.io/qwen-code-docs/',
    blurb: 'Qwen’s open-source agent (Gemini CLI fork). Qwen account or any OpenAI / Anthropic-compatible key.',
    install: { win: 'irm https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.ps1 | iex', mac: 'curl -fsSL https://qwen-code-assets.oss-cn-hangzhou.aliyuncs.com/installation/install-qwen-standalone.sh | bash', npm: '@qwen-code/qwen-code@latest' },
    signIn: 'Type /auth in a worker to sign in or set up an API key.',
    authFiles: () => [H('.qwen', 'oauth_creds.json'), { p: H('.qwen', 'settings.json'), has: /selectedType|apiKey/ }], authEnv: ['QWENCLOUD_API_KEY', 'BAILIAN_CODING_PLAN_API_KEY'],
    models: [['', 'default'], ['coder-model', 'coder-model'], ['qwen3.8-max', 'qwen3.8-max'], ['qwen3.7-plus', 'qwen3.7-plus']],
    // --session-id <uuid> up front; chats in ~/.qwen/projects/<folder>/chats/<id>.jsonl
    sessionIdUpFront: true, autoMode: true, autoDefault: true,
    hasSession: (m) => { const base = H('.qwen', 'projects'); try { return fs.readdirSync(base).some((d) => exists(path.join(base, d, 'chats', m.sessionId + '.jsonl'))); } catch { return false; } },
    args(m, ctx) {
      const a = [withModel(m, '-m'), '--approval-mode ' + (ctx.auto && !ctx.safe ? 'auto' : 'default')];
      if (ctx.safe) return join([...a, ctx.resumed ? '-c' : '']);
      return join([...a, '--include-directories ' + q(ctx.busDir), (ctx.resumed ? '-r ' : '--session-id ') + m.sessionId]);
    },
    busy: /esc to cancel\)|Waiting for user confirmation/i,
    needs: /Apply this change\?|Allow execution of|Do you want to proceed\?|Yes, allow once|Waiting for user confirmation/i,
    idle: /Type your message/i,
    headless: {
      args: (o) => ['--prompt', 'Answer the request above.', '--output-format', 'json', '--approval-mode', 'plan', '--chat-recording=false', ...(o.model ? ['-m', o.model] : [])],
      safeArgs: (o) => ['--prompt', 'Answer the request above.', '--output-format', 'json', ...(o.model ? ['-m', o.model] : [])],
      parse: (out) => { const j = jsonIn(out); const r = Array.isArray(j) ? [...j].reverse().find((x) => x && x.type === 'result') : j; if (r && r.is_error) throw new Error(String(r.result || 'error')); return r && r.result != null ? r.result : textOut(out); },
    },
  }),
  kimi: def('kimi', {
    label: 'Kimi Code', vendor: 'Moonshot AI', docs: 'https://moonshotai.github.io/kimi-code/',
    blurb: 'Moonshot’s coding agent (Kimi K3). Kimi account or other providers.',
    install: { win: 'irm https://code.kimi.com/kimi-code/install.ps1 | iex', mac: 'curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash', npm: '@moonshot-ai/kimi-code' },
    signIn: 'Run “kimi login” or type /login in a worker. (Needs Git for Windows on Windows.)',
    authFiles: () => [path.join(process.env.KIMI_CODE_HOME || H('.kimi-code'), 'credentials', 'kimi-code.json')],
    outdated: (v) => /^(kimi[^\d]*)?1\./i.test(String(v).replace(/^v/, '')), outdatedNote: 'This is the archived Kimi CLI 1.x: reinstall to get Kimi Code 2.',
    args: (m, ctx) => join([withModel(m, '-m'), ctx.safe ? '' : '--add-dir ' + q(ctx.busDir), ctx.resumed ? '-c' : '']),
    busy: /Working…|Compacting…/, needs: /Run this command\?|Write this file\?|Apply these edits\?|Approve once|Approve for this session/i,
    // no one-shot mode for the assistant: `kimi -p` approves tools automatically
  }),
  goose: def('goose', {
    label: 'Goose', vendor: 'AAIF (Block)', docs: 'https://goose-docs.ai/docs/guides/goose-cli-commands',
    blurb: 'Open-source agent with extensions, for 85+ model providers.',
    install: {
      mac: 'curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | CONFIGURE=false bash',
      win: "$env:CONFIGURE = 'false'; $f = Join-Path $env:TEMP 'goose_download_cli.ps1'; Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/aaif-goose/goose/main/download_cli.ps1' -OutFile $f; & $f",
    },
    signIn: 'Run “goose configure” once to pick a model provider.',
    authEnv: ['GOOSE_PROVIDER'],
    authFiles: () => [{ p: isWin ? path.join(process.env.APPDATA || H('AppData', 'Roaming'), 'Block', 'goose', 'config', 'config.yaml') : H('.config', 'goose', 'config.yaml'), has: /GOOSE_PROVIDER|active_provider/ }],
    launchEnv: { GOOSE_TELEMETRY_OFF: '1' },
    // sessions can be named up front, so a worker resumes its own: goose session -n <name> / -r -n <name>
    sessionIdUpFront: true, hasSession: (m) => !!m.agentStarted,
    args: (m, ctx) => 'session ' + (ctx.resumed ? '-r ' : '') + '-n asterris-' + String(m.sessionId).slice(0, 8),
    busy: /Ctrl\+C to interrupt/i, needs: /would like to call|do you allow\?/i, idle: /Enter to send/i,
    // no one-shot mode for the assistant: goose runs tools without asking by default
  }),
  cline: def('cline', {
    label: 'Cline CLI', vendor: 'Cline', docs: 'https://docs.cline.bot/cli/cli-reference',
    blurb: 'Cline’s open-source agent in the terminal, bring your own model.',
    install: { npm: 'cline' },
    signIn: 'Run “cline auth” (or sign in when a worker first starts).',
    authFiles: () => [H('.cline', 'data', 'settings', 'providers.json')], authEnv: ['CLINE_API_KEY'],
    versionArg: '-V', // -v is "verbose"
    effortValues: ['none', 'low', 'medium', 'high', 'xhigh'],
    args: (m, ctx) => join([withModel(m, '-m'), withEffort('cline', m, ctx, '--thinking ')]), // resuming needs a task id Asterris can't see yet, so each start is a new task
    needs: /Cline needs permission|Approve tool call\?|\[y\] Approve/i,
    headless: { args: (o) => ['--plan', '--json', ...(o.model ? ['-m', o.model] : []), 'Answer the request above.'], parse: ndjsonText((j) => j.type === 'run_result' && j.text) }, // plan = read-only
  }),
  vibe: def('vibe', {
    label: 'Mistral Vibe', vendor: 'Mistral AI', docs: 'https://docs.mistral.ai/vibe/code/cli',
    blurb: 'Mistral’s coding agent (Devstral / Mistral Large). Mistral account or API key.',
    install: {
      mac: 'curl -LsSf https://mistral.ai/vibe/install.sh | bash',
      win: "if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { irm https://astral.sh/uv/install.ps1 | iex; $env:Path = (Join-Path $env:USERPROFILE '.local\\bin') + ';' + $env:Path }; uv tool install --python 3.14 mistral-vibe",
    },
    signIn: 'Sign in in the browser or paste a Mistral API key the first time a worker starts.',
    authEnv: ['MISTRAL_API_KEY'], authFiles: () => [{ p: H('.vibe', '.env'), has: /MISTRAL_API_KEY/ }],
    versionArg: '-v',
    effortValues: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], autoMode: true, autoDefault: true,
    args: (m, ctx) => join([withModel(m), ctx.resumed ? '' : withEffort('vibe', m, ctx, '--thinking '), ctx.auto && !ctx.safe ? '--smart-approve' : '', ctx.safe ? '' : '--add-dir ' + q(ctx.busDir), !ctx.safe && ctx.autoTrust ? '--trust' : '', ctx.resumed ? '-c' : '']),
    needsFirst: true, // the interrupt hint stays on screen during approvals
    busy: /to interrupt\)/i, needs: /Waiting for approval|Permission for the|Allow once|Allow for remainder/i, idle: /· accept edits|· ask|· auto-approve|· smart-approve/i,
    headless: {
      systemFile: true, env: { VIBE_SESSION_LOGGING__ENABLED: 'false' },
      args: (o) => ['-p', '--output', 'json', '--approval-policy', 'ask', '--system-prompt-file', o.systemFile, ...(o.model ? ['--model', o.model] : [])],
      parse: (out) => {
        const j = jsonIn(out), list = Array.isArray(j) ? j : (j && (j.messages || j.entries)) || [];
        const last = [...list].reverse().find((e) => e && e.role === 'assistant' && (e.type === 'message' || !e.type));
        if (!last) return textOut(out);
        return Array.isArray(last.content) ? last.content.map((c) => c.text || '').join('') : String(last.content || '');
      },
    },
  }),
  aider: def('aider', {
    label: 'Aider', vendor: 'Aider', docs: 'https://aider.chat/docs/',
    blurb: 'The original open-source pair programmer, bring your own model (development has slowed).',
    install: { win: 'irm https://aider.chat/install.ps1 | iex', mac: 'curl -LsSf https://aider.chat/install.sh | sh' },
    signIn: 'Uses your provider keys (ANTHROPIC_API_KEY, OPENAI_API_KEY, …) or offers OpenRouter on first start.',
    authEnv: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'DEEPSEEK_API_KEY', 'OPENROUTER_API_KEY'],
    authFiles: () => [H('.aider', 'oauth-keys.env')],
    effortValues: ['low', 'medium', 'high'],
    args: (m, ctx) => join([withModel(m), withEffort('aider', m, ctx, '--reasoning-effort '), ctx.resumed ? '--restore-chat-history' : '']),
    busy: /Waiting for /, needs: /\(Y\)es\/\(N\)o/, idle: /(^|\n)(ask|architect|code)?>\s*$/,
    headless: {
      promptFile: true,
      args: (o) => ['--message-file', o.promptFile, '--chat-mode', 'ask', '--no-pretty', '--no-stream', '--yes-always', '--no-auto-commits', '--no-git', '--map-tokens', '0', '--no-check-update', '--no-show-release-notes', ...(o.model ? ['--model', o.model] : [])],
      parse: textOut,
    },
  }),
};
// NDJSON event stream -> the answer text (joined from the events `pick` returns text for)
function ndjsonText(pick) {
  return (out) => {
    const parts = [];
    for (const line of String(out || '').split(/\r?\n/)) { if (line[0] !== '{') continue; let j; try { j = JSON.parse(line); } catch { continue; } if (j.type === 'error' || j.error) throw new Error(String((j.error && (j.error.message || j.error)) || j.message || 'error')); const t = pick(j); if (t) parts.push(String(t)); }
    return parts.length ? parts.join('') : textOut(out);
  };
}

// ---------- helpers used by the entries ----------
// the first JSON object in a CLI's output (CLIs sometimes print warnings before it)
function jsonIn(out) {
  const s = String(out || '').trim(); try { return JSON.parse(s); } catch {}
  for (let i = s.indexOf('{'); i >= 0; i = s.indexOf('{', i + 1)) { const e = s.lastIndexOf('}'); if (e < i) break; try { return JSON.parse(s.slice(i, e + 1)); } catch {} }
  return null;
}
const normDir = (p) => { const r = path.resolve(String(p || '')).replace(/[\\/]+$/, ''); return isWin ? r.toLowerCase() : r; };
// Codex: $CODEX_HOME/sessions/YYYY/MM/DD/rollout-<time>-<uuid>.jsonl, whose first line records the folder (cwd).
// Picks the oldest conversation in this worker's folder started after the worker first ran, that no other worker claimed.
function codexFindSession(m, claimed, codexHome) {
  const base = path.join(codexHome, 'sessions'), since = (m.agentStartedAt || 0) - 120000, want = normDir(m.cwd), found = [];
  const ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
  for (const y of ls(base)) for (const mo of ls(path.join(base, y))) for (const d of ls(path.join(base, y, mo))) {
    if (Date.UTC(+y, +mo - 1, +d) + 86400000 * 2 < since) continue; // day folders older than the worker
    const dir = path.join(base, y, mo, d);
    for (const f of ls(dir)) {
      const mm = /^rollout-.*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(f); if (!mm || claimed.has(mm[1])) continue;
      // created after the worker first ran (an older conversation still in use in this folder has a recent mtime but an old birthtime)
      const fp = path.join(dir, f); let st; try { st = fs.statSync(fp); } catch { continue; }
      const created = st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs; if (created < since) continue;
      let head = ''; try { const fd = fs.openSync(fp, 'r'), b = Buffer.alloc(Math.min(st.size, 262144)); fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd); head = b.toString('utf8'); } catch { continue; }
      const c = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(head); if (!c) continue;
      let cwd; try { cwd = JSON.parse('"' + c[1] + '"'); } catch { continue; }
      if (normDir(cwd) === want) found.push({ id: mm[1], t: created });
    }
  }
  found.sort((a, b) => a.t - b.t); return found.length ? found[0].id : '';
}

// How each agent can be signed in: its own subscription login, or an API key kept (encrypted) by Asterris.
AGENTS.claude.auths = [['subscription', 'Claude subscription', ''], ['api', 'Anthropic API key', 'anthropic'], ['openrouter', 'OpenRouter key', 'openrouter']];
AGENTS.codex.auths = [['subscription', 'ChatGPT subscription', ''], ['api', 'OpenAI API key', 'openai']];
AGENTS.gemini.auths = [['subscription', 'Own sign-in (Vertex AI…)', ''], ['api', 'Gemini API key', 'gemini']];

// Environment for a worker's auth mode. Returns { env, unset, pre } where pre is an optional shell command run before the agent.
// Subscription mode removes stray API-key variables so the user's choice is what's actually used.
function authEnv(agentId, m, keys, asterrisHome, command) {
  const cmd = q(command || (AGENTS[agentId] && AGENTS[agentId].cmd) || agentId);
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
      // keep API-key mode separate from the user's ChatGPT login: its own CODEX_HOME, logged in with the key once.
      // Keep this path short: Codex puts a socket in it, and socket paths are limited to ~100 characters.
      const ch = codexApiHome(asterrisHome); try { fs.mkdirSync(ch, { recursive: true }); } catch {}
      env.CODEX_HOME = ch; env.OPENAI_API_KEY = keys.get('openai');
      if (!exists(path.join(ch, 'auth.json'))) pre = isWin ? `$env:OPENAI_API_KEY | & ${cmd} login --with-api-key *> $null; ` : `printenv OPENAI_API_KEY | ${cmd} login --with-api-key >/dev/null 2>&1; `;
    }
  } else if (agentId === 'gemini') {
    unset.push('GEMINI_API_KEY');
    if (mode === 'api') env.GEMINI_API_KEY = keys.get('gemini');
  }
  const A = AGENTS[agentId];
  if (A && A.authEnvFor) { const r = A.authEnvFor(mode, keys) || {}; unset.push(...(r.unset || [])); Object.assign(env, r.env || {}); }
  return { env, unset, pre };
}
// (earlier versions used <home>/codex-apikey; keep it if it exists and its socket path still fits)
function codexApiHome(asterrisHome) { const old = path.join(asterrisHome, 'codex-apikey'); return exists(old) && old.length < 60 ? old : path.join(asterrisHome, 'cx'); }

// ---------- finding agents on this computer ----------
const supported = (a) => !a.platforms || a.platforms.includes(process.platform);
function commandFor(id, settings) {
  const a = AGENTS[id], s = settings || {}; if (!a) return id;
  return (id === 'claude' ? s.claudeCommand : s[id + 'Command']) || a.cmd;
}
function signedIn(a) {
  if (a.authEnv.some((v) => process.env[v])) return true;
  const files = a.authFiles(); if (!files.length) return null; // no way to tell
  return files.some((f) => (typeof f === 'string' ? exists(f) : f.has instanceof RegExp ? f.has.test(readSmall(f.p)) : readSmall(f.p).includes(f.has)));
}
// the install command to show/run on this computer, picking one whose tools are available
function installFor(a, tools) {
  const i = a.install || {}, npm = i.npm ? `npm install -g ${i.npm}` : '';
  if (isWin) {
    if (i.win && (!i.winNeeds || tools[i.winNeeds])) return { cmd: i.win };
    if (npm) return { cmd: npm, note: tools.npm ? '' : 'Needs Node.js 20 or newer (nodejs.org).' };
    return { cmd: i.win || '', note: i.winNeeds && !tools[i.winNeeds] ? `Needs ${i.winNeeds}.` : '' };
  }
  if (i.mac && (!i.macNeeds || tools[i.macNeeds])) return { cmd: i.mac };
  if (npm) return { cmd: npm, note: tools.npm ? '' : 'Needs Node.js 20 or newer (nodejs.org) or Homebrew.' };
  return { cmd: i.mac || '', note: i.macNeeds && !tools[i.macNeeds] ? `Needs ${i.macNeeds === 'brew' ? 'Homebrew (brew.sh)' : i.macNeeds}.` : '' };
}
function toolsHere() { return { npm: !!D.resolve('npm'), brew: !isWin && !!D.resolve('brew'), uv: !!D.resolve('uv'), pipx: !!D.resolve('pipx'), winget: isWin && !!D.resolve('winget') }; }

async function scan(settings) {
  await D.refreshPath();
  const tools = toolsHere();
  const rows = await Promise.all(Object.values(AGENTS).map(async (a) => {
    const command = commandFor(a.id, settings), ok = supported(a);
    let full = ok ? D.resolve(command) : '', v = '', viaAlt = false;
    if (!full && ok && command === a.cmd) for (const alt of a.alt) { full = D.resolve(alt); if (full) { viaAlt = true; break; } }
    if (full) v = await D.version(full, a.versionArg);
    if (viaAlt && a.altMatch && !a.altMatch.test(v)) { full = ''; v = ''; } // a different program with the same generic name
    let si = full ? signedIn(a) : null;
    if (full && si !== true && a.authCmd) { const r = await D.execCli(full, a.authCmd, { timeout: 10000 }); si = r.ok; }
    const inst = installFor(a, tools);
    return { id: a.id, label: a.label, vendor: a.vendor, blurb: a.blurb, docs: a.docs, popular: a.popular, supported: ok, installed: !!full, path: full, version: v,
      note: full && a.outdated && a.outdated(v) ? a.outdatedNote : '',
      signedIn: si, install: inst.cmd, installNote: inst.note || '', signIn: a.signIn, models: a.models, efforts: a.effortValues.length > 0, effortValues: a.effortValues, autoMode: !!a.autoMode, chat: a.transcript,
      command, cmd: a.cmd, auths: a.auths, headless: !!a.headless };
  }));
  return { at: Date.now(), platform: process.platform, tools, agents: rows };
}

// which agents the user picked in setup (default: every installed one)
function enabledIds(settings, scanResult) {
  const inst = ((scanResult && scanResult.agents) || []).filter((r) => r.installed).map((r) => r.id);
  const en = settings && Array.isArray(settings.enabledAgents) ? settings.enabledAgents : null;
  return en ? inst.filter((id) => en.includes(id)) : inst;
}

// run an agent's official install command; resolves true when it worked
async function install(id, onData) {
  const a = AGENTS[id]; if (!a) return false;
  await D.refreshPath();
  const inst = installFor(a, toolsHere());
  if (!inst.cmd) { onData('No automatic install for this computer. See the docs link.\n'); return false; }
  if (inst.note) { onData(inst.note + '\n'); return false; }
  onData('> ' + inst.cmd + '\n');
  const ok = await D.runInstall(inst.cmd, onData);
  await D.refreshPath();
  return ok;
}

module.exports = { AGENTS, newEffort, newAutoMode, P, scan, q, authEnv, install, commandFor, enabledIds, jsonIn, safeModel, codexApiHome };
