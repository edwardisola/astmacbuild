// The user's budget sets how hard each worker thinks. It is not a token cap: no agent CLI we checked offers a reliable one
// for an interactive session, so the assistant says so rather than pretend. Effort levels the user picked are left alone.
const LEVELS = { tight: 'low', balanced: 'medium', generous: 'high' };
const ASK_AGAIN = 7 * 24 * 3600000; // once a week at most

const due = (s, now = Date.now()) => now - (s.budgetAskedAt || 0) >= ASK_AGAIN;
function apply(core, workers = core.workers) {
  const level = LEVELS[core.settings.budget]; if (!level) return 0;
  return workers.filter((w) => core.setEffort(w, level, { by: 'budget' }).ok).length;
}
// choice: 'tight' | 'balanced' | 'generous', or '' for "not now" (keeps the last answer, asks again next week)
function choose(core, choice, now = Date.now()) {
  core.settings.budgetAskedAt = now;
  if (!LEVELS[choice]) return 0;
  core.settings.budget = choice; return apply(core);
}
module.exports = { due, apply, choose, LEVELS };
