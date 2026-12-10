# Asterris for macOS

Asterris is an infinite canvas for running AI coding agents (Claude Code, Codex, Gemini CLI) side by side on your own computer.

## Download

| Your Mac | Installer |
|---|---|
| Apple Silicon (M1 and newer) | [Asterris-arm64.dmg](https://github.com/edwardisola/astmacbuild/releases/latest/download/Asterris-arm64.dmg) |
| Intel | [Asterris-x64.dmg](https://github.com/edwardisola/astmacbuild/releases/latest/download/Asterris-x64.dmg) |

Open the file and drag Asterris into Applications. The app isn't registered with Apple yet, so macOS blocks it the first time: try to open it, then go to **System Settings → Privacy & Security** and press **Open Anyway**. Then see section 4 to install a coding agent.

The rest of this page is for building it yourself instead, which takes about 5 minutes and needs no Apple developer account.

---

## 1. One-time setup

You need these installed on the Mac:

| What | Check it's there | How to install |
|---|---|---|
| **Xcode command line tools** (gives you `git`) | `git --version` | `xcode-select --install` |
| **Node.js 20 or newer** | `node --version` | Download the LTS installer from [nodejs.org](https://nodejs.org), or `brew install node` |

Open **Terminal** (Applications → Utilities → Terminal) to run these.

## 2. Get the code and build

```bash
git clone https://github.com/edwardisola/astmacbuild.git
cd astmacbuild
npm install
npm run dist:mac
```

- `npm install` downloads Electron and the other dependencies (about 300 MB, one-time).
- `npm run dist:mac` builds the app. It takes 1–3 minutes.

When it finishes, the installers are in the **`dist/`** folder:

| File | For |
|---|---|
| `Asterris-<version>-arm64.dmg` | Apple Silicon Macs (M1, M2, M3, M4 and newer) |
| `Asterris-<version>-x64.dmg` | Older Intel Macs |

Not sure which you have? Apple menu → **About This Mac**: "Chip: Apple M…" means arm64, "Processor: Intel…" means x64.

## 3. Install

1. Open the `.dmg` for your Mac (`open dist/*arm64.dmg` from Terminal, or double-click it in Finder).
2. Drag **Asterris** into **Applications**.
3. Open it from Applications or Launchpad.

Because you built it on your own Mac, it should open straight away. If macOS ever says the app "can't be opened" or "is from an unidentified developer", go to **System Settings → Privacy & Security** and press **Open Anyway**. You only need to do that once.

## 4. Install at least one coding agent

Asterris runs the agent tools you already use. Install any of them in Terminal and sign in once:

| Agent | Install | Sign in |
|---|---|---|
| Claude Code | `npm install -g @anthropic-ai/claude-code` | run `claude` and log in |
| Codex (OpenAI) | `npm install -g @openai/codex` | run `codex` → "Sign in with ChatGPT" |
| Gemini CLI (Google) | `npm install -g @google/gemini-cli` | run `gemini` and pick a sign-in |

Prefer API keys? Open Asterris → the **key** button in the left toolbar, and add an Anthropic, OpenAI, Gemini or OpenRouter key. Keys are encrypted in your Mac's Keychain and never leave the computer.

Asterris finds installed agents automatically each time it starts.

## 5. Getting the latest version

Self-built Mac copies don't update themselves. To update:

```bash
cd astmacbuild
git pull
npm install
npm run dist:mac
```

Then open the new `.dmg` from `dist/` and drag Asterris into Applications again, choosing **Replace**.
Your canvases, workers, settings and API keys are kept (they live in `~/.asterris-desktop`, not inside the app).

---

## Good to know

- **Your data:** everything Asterris saves is in `~/.asterris-desktop` in your home folder. Signing in (optional) also saves your canvas layout to your Asterris account so it follows you to other computers.
- **Run without building:** `npm start` opens Asterris straight from the source code. Handy for a quick look.
- **Only one Asterris at a time:** opening it again just brings the existing window to the front.

## Troubleshooting

| Problem | Fix |
|---|---|
| `xcrun: error: invalid active developer path` | Run `xcode-select --install` and try again. |
| `npm install` errors about `node-pty` or `gyp` | Make sure the Xcode command line tools are installed, then run `npm rebuild node-pty`. |
| Asterris says no agents are installed | Open Terminal and check that `claude --version` (or `codex`, `gemini`) works there. Asterris uses your login shell's PATH. If the command works in Terminal but not in Asterris, add its folder to `~/.zprofile`. |
| The build fails with an icon or signing error | Make sure you're on the latest `git pull`. This repo builds unsigned on purpose, so no Apple certificate is needed. |
| Workers sit at "starting" | Run the agent once in Terminal (e.g. `claude`) to finish its own first-run sign-in, then restart the worker in Asterris. |

Questions or problems: open an issue on this repo, or visit [asterriscode.com](https://www.asterriscode.com).
