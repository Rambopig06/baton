/**
 * Rovo actions (also exposed as MCP tools through the rovo:mcp module).
 * Each action returns a short, factual text the agent can quote. Nothing here changes Jira data.
 */
import { getMyself, buildPlan, analyseIssue, getIssueHandover, listHandovers } from './lib/baton';

const KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;

function normaliseKey(raw) {
  const key = String(raw || '').trim().toUpperCase();
  if (!KEY_RE.test(key)) throw new Error(`"${raw}" is not a Jira issue key (expected something like SCRUM-12).`);
  return key;
}

async function getIssueHandoverAction({ issueKey }) {
  const key = normaliseKey(issueKey);
  const h = await getIssueHandover(key);
  if (!h) return { found: false, message: `${key} has no Baton handover record.` };
  return {
    found: true,
    issueKey: key,
    previousOwner: h.from.displayName,
    newOwner: h.to.displayName,
    whyNewOwner: h.to.why,
    awayFrom: h.awayFrom,
    awayUntil: h.awayUntil,
    risk: h.risk,
    watchOutFor: h.riskReasons,
    lastNoteFromPreviousOwner: h.note,
    decisions: (h.decisions || []).map((d) => `${d.text} (${d.by}, ${String(d.at).slice(0, 10)})`),
    openQuestions: (h.openQuestions || []).map((q) => `${q.text} (${q.by})`),
    blockers: (h.blockers || []).map((b) => `${b.key} ${b.summary} [${b.status}]`),
    handoverPage: h.pageUrl,
  };
}

async function findContextHolderAction({ issueKey }) {
  const key = normaliseKey(issueKey);
  const a = await analyseIssue(key, null);
  return {
    issueKey: key,
    summary: a.summary,
    status: a.status,
    ranking: a.candidates.slice(0, 5).map((c, i) => ({ rank: i + 1, name: c.displayName, score: c.score, because: c.why })),
    decisionsFound: a.decisions.map((d) => d.text),
  };
}

async function draftMyHandoverAction({ awayUntil }) {
  const me = await getMyself();
  const until = /^\d{4}-\d{2}-\d{2}$/.test(String(awayUntil || '')) ? awayUntil : null;
  const plan = await buildPlan({ accountId: me.accountId, awayUntil: until });
  return {
    person: me.displayName,
    awayUntil: until,
    totals: plan.stats,
    items: plan.items.map((i) => ({
      issueKey: i.key,
      summary: i.summary,
      risk: i.risk,
      watchOutFor: i.riskReasons,
      suggestedSuccessor: i.successor ? `${i.successor.displayName} (${i.successor.why})` : 'nobody – needs a decision',
      openQuestions: i.openQuestions.map((q) => q.text),
    })),
    decisions: plan.decisions.map((d) => `${d.issueKey}: ${d.text}`),
    recentDocs: plan.pages.map((p) => p.title),
    nextStep: 'Open Apps > Baton in Jira to review and apply this handover (reassign, comment and publish a Confluence page).',
  };
}

async function listActiveHandoversAction({ includeFinished }) {
  const list = await listHandovers({ includeFinished: includeFinished === true || includeFinished === 'true' });
  if (!list.length) return { message: 'Nobody is away according to Baton.' };
  return list.map((h) => ({
    person: h.leaver.displayName,
    awayFrom: h.awayFrom,
    awayUntil: h.awayUntil,
    coveredBy: h.issues.map((i) => `${i.key} → ${i.to}`),
    handoverPage: h.pageUrl,
  }));
}

/** Wraps an action so errors come back as a readable message instead of a failed call. */
const safe = (name, fn) => async (payload) => {
  try {
    return await fn(payload || {});
  } catch (e) {
    console.error(name, e);
    return { error: e.message };
  }
};

export const getIssueHandoverFn = safe('get-issue-handover', getIssueHandoverAction);
export const findContextHolderFn = safe('find-context-holder', findContextHolderAction);
export const draftMyHandoverFn = safe('draft-my-handover', draftMyHandoverAction);
export const listActiveHandoversFn = safe('list-active-handovers', listActiveHandoversAction);
