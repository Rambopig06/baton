/**
 * Baton core logic.
 *
 * Everything that reads Jira/Confluence and turns it into a handover plan lives here, so the
 * global page, the issue panel and the Rovo actions all give the same answer.
 *
 * All product calls use asUser(): Baton only ever sees what the person using it is allowed to see.
 */
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';

export const PROPERTY_KEY = 'baton.handover';
const MAX_ISSUES = 40;

// Words that usually mark a decision in a comment (English + Korean, since the author's team writes both).
const DECISION_RE = /\b(decided|decision|agreed|we will|we'll go with|going with|let's go with|final(?:ly)?:|resolution:)\b|결정|합의|확정/i;

/* ------------------------------------------------------------------ helpers */

async function jira(path, options = {}) {
  const res = await api.asUser().requestJira(path, {
    ...options,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) throw new Error(`Jira ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function confluence(path, options = {}) {
  const res = await api.asUser().requestConfluence(path, {
    ...options,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Confluence ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

/** Flattens Atlassian Document Format into plain text and collects mentioned account ids. */
export function adfToText(node, mentions = new Set()) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  if (node.type === 'mention') {
    if (node.attrs?.id) mentions.add(node.attrs.id);
    return node.attrs?.text || '@someone';
  }
  if (node.type === 'hardBreak') return '\n';
  const inner = (node.content || []).map((c) => adfToText(c, mentions)).join('');
  const block = ['paragraph', 'heading', 'listItem', 'blockquote', 'codeBlock'].includes(node.type);
  return block ? `${inner}\n` : inner;
}

const clip = (s, n = 220) => (s.length > n ? `${s.slice(0, n - 1).trim()}…` : s.trim());
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
const isDone = (status) => status?.statusCategory?.key === 'done';

function splitSentences(text) {
  return text
    .split(/(?<=[.!?。])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

/* ------------------------------------------------------------- data access */

export async function getMyself() {
  const me = await jira(route`/rest/api/3/myself`);
  return { accountId: me.accountId, displayName: me.displayName, avatarUrl: me.avatarUrls?.['48x48'] };
}

async function getUser(accountId) {
  const u = await jira(route`/rest/api/3/user?accountId=${accountId}`);
  return { accountId: u.accountId, displayName: u.displayName, avatarUrl: u.avatarUrls?.['48x48'], active: u.active };
}

async function searchOpenIssues(accountId) {
  const body = {
    jql: `assignee = "${accountId}" AND statusCategory != Done ORDER BY priority DESC, updated DESC`,
    fields: ['summary', 'status', 'priority', 'duedate', 'project', 'issuetype', 'labels', 'updated'],
    maxResults: MAX_ISSUES,
  };
  const res = await jira(route`/rest/api/3/search/jql`, { method: 'POST', body: JSON.stringify(body) });
  return res.issues || [];
}

async function getIssueDetail(key) {
  return jira(
    route`/rest/api/3/issue/${key}?fields=summary,status,priority,duedate,reporter,assignee,issuelinks,comment,labels,project&expand=changelog`
  );
}

/* ----------------------------------------------------------- the analysis */

/**
 * Reads one issue and works out who else holds its context, what was decided,
 * what is still unanswered and whether it is blocked.
 */
export async function analyseIssue(key, leaverId) {
  const issue = await getIssueDetail(key);
  const f = issue.fields;
  const people = new Map(); // accountId -> { user, comments, edits, mentions, reporter }
  const touch = (user, field, n = 1) => {
    if (!user?.accountId || user.accountId === leaverId) return;
    if (user.accountType && user.accountType !== 'atlassian') return; // skip apps/bots
    const p = people.get(user.accountId) || {
      user: { accountId: user.accountId, displayName: user.displayName, avatarUrl: user.avatarUrls?.['48x48'] },
      comments: 0, edits: 0, mentions: 0, reporter: 0, watcher: 0,
    };
    p[field] += n;
    people.set(user.accountId, p);
  };

  touch(f.reporter, 'reporter');
  try {
    const w = await jira(route`/rest/api/3/issue/${key}/watchers`);
    (w?.watchers || []).forEach((u) => touch(u, 'watcher'));
  } catch (e) {
    console.warn('watchers failed', key, e.message);
  }

  const comments = (f.comment?.comments || []).map((c) => {
    const mentions = new Set();
    const text = adfToText(c.body, mentions).trim();
    return { id: c.id, author: c.author, created: c.created, text, mentions: [...mentions] };
  });

  const decisions = [];
  let lastLeaverNote = null;
  let lastLeaverCommentAt = null;
  for (const c of comments) {
    touch(c.author, 'comments');
    c.mentions.forEach((id) => {
      if (id !== leaverId) {
        const known = people.get(id);
        touch(known ? known.user : { accountId: id, displayName: id, accountType: 'atlassian' }, 'mentions');
      }
    });
    for (const s of splitSentences(c.text)) {
      if (DECISION_RE.test(s)) decisions.push({ text: clip(s), by: c.author?.displayName, at: c.created, issueKey: key });
    }
    if (c.author?.accountId === leaverId) {
      lastLeaverNote = clip(c.text, 260);
      lastLeaverCommentAt = c.created;
    }
  }

  // A question is "open" when nobody other than the asker commented after it.
  const openQuestions = comments
    .filter((c, idx) => c.text.includes('?') && !comments.slice(idx + 1).some((later) => later.author?.accountId !== c.author?.accountId))
    .map((c) => ({ text: clip(c.text, 200), by: c.author?.displayName, at: c.created }));

  for (const h of issue.changelog?.histories || []) touch(h.author, 'edits');

  const blockers = (f.issuelinks || [])
    .filter((l) => l.inwardIssue && /block/i.test(l.type?.inward || '') && !isDone(l.inwardIssue.fields?.status))
    .map((l) => ({ key: l.inwardIssue.key, summary: l.inwardIssue.fields?.summary, status: l.inwardIssue.fields?.status?.name }));
  const statusBlocked = /block|hold|대기|보류/i.test(f.status?.name || '') || (f.labels || []).some((x) => /block/i.test(x));

  const candidates = [...people.values()]
    .map((p) => {
      const score = Math.min(p.comments, 5) * 3 + Math.min(p.edits, 5) + p.mentions * 2 + p.reporter * 2 + p.watcher;
      const why = [];
      if (p.comments) why.push(`${p.comments} comment${p.comments > 1 ? 's' : ''}`);
      if (p.edits) why.push(`${p.edits} edit${p.edits > 1 ? 's' : ''}`);
      if (p.mentions) why.push(`mentioned ${p.mentions}×`);
      if (p.reporter) why.push('reporter');
      if (p.watcher) why.push('watching');
      return { ...p.user, score, why: why.join(', ') };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score);

  return {
    key,
    summary: f.summary,
    status: f.status?.name,
    statusCategory: f.status?.statusCategory?.key,
    priority: f.priority?.name,
    duedate: f.duedate,
    project: f.project?.key,
    candidates,
    decisions,
    openQuestions,
    blockers,
    statusBlocked,
    lastLeaverNote,
    lastLeaverCommentAt,
  };
}

/** Recent Confluence pages the person worked on, so the handover points to their docs. */
async function recentPages(accountId) {
  try {
    const cql = `contributor = "${accountId}" AND type = page AND lastmodified >= now("-90d") ORDER BY lastmodified DESC`;
    const res = await confluence(route`/wiki/rest/api/search?cql=${cql}&limit=8`);
    return (res.results || []).map((r) => ({
      title: r.content?.title || r.title,
      url: r.url ? `${res._links?.base || ''}${r.url}` : null,
      lastModified: r.lastModified || r.friendlyLastModified,
    }));
  } catch (e) {
    // Confluence may not be installed on every site; the handover still works without it.
    console.warn('recentPages failed', e.message);
    return [];
  }
}

/**
 * Builds the full handover plan for a person.
 * Successors are picked greedily with a workload penalty so one colleague does not get everything.
 */
export async function buildPlan({ accountId, awayFrom, awayUntil }) {
  const leaver = await getUser(accountId);
  const open = await searchOpenIssues(accountId);
  const analysed = [];
  // Small batches keep us well inside Forge's rate limits.
  for (let i = 0; i < open.length; i += 6) {
    const batch = open.slice(i, i + 6);
    analysed.push(...(await Promise.all(batch.map((it) => analyseIssue(it.key, accountId)))));
  }

  const load = new Map();
  const today = new Date().toISOString().slice(0, 10);
  const items = analysed.map((a) => {
    const ranked = a.candidates
      .map((c) => ({ ...c, effective: c.score - 1.5 * (load.get(c.accountId) || 0) }))
      .sort((x, y) => y.effective - x.effective);
    const successor = ranked[0] || null;
    if (successor) load.set(successor.accountId, (load.get(successor.accountId) || 0) + 1);

    const dueWhileAway = !!(a.duedate && awayUntil && a.duedate <= awayUntil);
    const blocked = a.blockers.length > 0 || a.statusBlocked;
    const staleNote = !a.lastLeaverCommentAt || daysBetween(a.lastLeaverCommentAt, today) > 14;
    const reasons = [];
    if (!successor) reasons.push('nobody else has touched this issue');
    if (dueWhileAway) reasons.push(`due ${a.duedate}, while you are away`);
    if (blocked) reasons.push(a.blockers.length ? `blocked by ${a.blockers.map((b) => b.key).join(', ')}` : `status "${a.status}"`);
    if (a.openQuestions.length) reasons.push(`${a.openQuestions.length} unanswered question${a.openQuestions.length > 1 ? 's' : ''}`);
    if (staleNote) reasons.push(a.lastLeaverCommentAt ? 'your last note is over 2 weeks old' : 'you never left a note');

    let risk = 'low';
    if (!successor || (dueWhileAway && blocked) || (dueWhileAway && a.openQuestions.length)) risk = 'high';
    else if (dueWhileAway || blocked || a.openQuestions.length || staleNote) risk = 'medium';

    return {
      ...a,
      successor: successor ? { accountId: successor.accountId, displayName: successor.displayName, avatarUrl: successor.avatarUrl, why: successor.why, score: successor.score } : null,
      alternatives: ranked.slice(1).map((c) => ({ accountId: c.accountId, displayName: c.displayName, why: c.why })),
      dueWhileAway,
      blocked,
      risk,
      riskReasons: reasons,
    };
  });

  // Everyone who showed up on any of the person's issues is a possible owner for the orphans.
  const team = new Map();
  analysed.forEach((a) => a.candidates.forEach((c) => {
    const t = team.get(c.accountId) || { accountId: c.accountId, displayName: c.displayName, avatarUrl: c.avatarUrl, issues: 0 };
    t.issues += 1;
    team.set(c.accountId, t);
  }));
  items.forEach((i) => {
    const known = new Set([i.successor?.accountId, ...i.alternatives.map((x) => x.accountId)]);
    [...team.values()].filter((t) => !known.has(t.accountId)).forEach((t) => {
      i.alternatives.push({ accountId: t.accountId, displayName: t.displayName, why: `on the team (${t.issues} related issue${t.issues > 1 ? 's' : ''})` });
    });
  });

  const order = { high: 0, medium: 1, low: 2 };
  items.sort((x, y) => order[x.risk] - order[y.risk]);

  return {
    leaver,
    awayFrom: awayFrom || today,
    awayUntil: awayUntil || null,
    generatedAt: new Date().toISOString(),
    items,
    decisions: items.flatMap((i) => i.decisions).slice(0, 15),
    pages: await recentPages(accountId),
    stats: {
      total: items.length,
      high: items.filter((i) => i.risk === 'high').length,
      medium: items.filter((i) => i.risk === 'medium').length,
      noSuccessor: items.filter((i) => !i.successor).length,
      people: new Set(items.filter((i) => i.successor).map((i) => i.successor.accountId)).size,
    },
  };
}

/* ------------------------------------------------------------- hand over */

function adfDoc(blocks) {
  return { type: 'doc', version: 1, content: blocks };
}
const p = (...nodes) => ({ type: 'paragraph', content: nodes.filter(Boolean) });
const t = (text, marks) => (text ? { type: 'text', text, ...(marks ? { marks } : {}) } : null);
const mention = (u) => ({ type: 'mention', attrs: { id: u.accountId, text: `@${u.displayName}` } });

const esc = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function handoverPageHtml(plan, assignments, siteUrl) {
  const rows = plan.items
    .filter((i) => assignments[i.key])
    .map((i) => {
      const to = assignments[i.key];
      return `<tr><td><a href="${esc(siteUrl)}/browse/${esc(i.key)}">${esc(i.key)}</a> ${esc(i.summary)}</td>
<td>${esc(i.status)}</td><td>${i.risk.toUpperCase()}</td><td>${esc(to.displayName)}<br/><em>${esc(to.why || '')}</em></td>
<td>${esc(i.lastLeaverNote || '—')}</td><td>${esc(i.riskReasons.join('; ') || '—')}</td></tr>`;
    })
    .join('');
  const decisions = plan.decisions.map((d) => `<li><strong>${esc(d.issueKey)}</strong> – ${esc(d.text)} <em>(${esc(d.by || '')})</em></li>`).join('');
  const questions = plan.items
    .flatMap((i) => i.openQuestions.map((q) => `<li><strong>${esc(i.key)}</strong> – ${esc(q.text)} <em>(${esc(q.by || '')})</em></li>`))
    .join('');
  const pages = plan.pages.map((pg) => `<li>${pg.url ? `<a href="${esc(pg.url)}">${esc(pg.title)}</a>` : esc(pg.title)}</li>`).join('');
  return `<p><strong>${esc(plan.leaver.displayName)}</strong> is away from <strong>${esc(plan.awayFrom)}</strong>${
    plan.awayUntil ? ` until <strong>${esc(plan.awayUntil)}</strong>` : ''
  }. This page was generated by Baton from Jira and Confluence activity.</p>
<h2>Handed-over work</h2>
<table><tbody><tr><th>Issue</th><th>Status</th><th>Risk</th><th>New owner (why)</th><th>Last note from owner</th><th>Watch out for</th></tr>${rows}</tbody></table>
<h2>Decisions already made</h2>${decisions ? `<ul>${decisions}</ul>` : '<p>No decisions found in comments.</p>'}
<h2>Questions still open</h2>${questions ? `<ul>${questions}</ul>` : '<p>No open questions.</p>'}
<h2>Recent documents</h2>${pages ? `<ul>${pages}</ul>` : '<p>No recent Confluence pages.</p>'}`;
}

export async function listSpaces() {
  try {
    const res = await confluence(route`/wiki/api/v2/spaces?limit=50&status=current`);
    return (res.results || []).map((s) => ({ id: s.id, key: s.key, name: s.name }));
  } catch (e) {
    console.warn('listSpaces failed', e.message);
    return [];
  }
}

/**
 * Executes the handover: reassigns issues, leaves a comment with context, stores the record
 * on each issue (issue property) and in app storage, and optionally publishes a Confluence page.
 */
export async function applyHandover({ plan, assignments, spaceId, siteUrl, notify }) {
  const results = [];
  let page = null;

  if (spaceId) {
    try {
      const body = {
        spaceId,
        status: 'current',
        title: `Handover – ${plan.leaver.displayName} (${plan.awayFrom}${plan.awayUntil ? ` → ${plan.awayUntil}` : ''})`,
        body: { representation: 'storage', value: handoverPageHtml(plan, assignments, siteUrl) },
      };
      let created;
      try {
        created = await confluence(route`/wiki/api/v2/pages`, { method: 'POST', body: JSON.stringify(body) });
      } catch (e) {
        // A handover for the same person and dates already exists: keep it and add a timestamped revision.
        if (!/already exists/i.test(e.message)) throw e;
        body.title = `${body.title} · ${new Date().toISOString().slice(11, 16)} UTC`;
        created = await confluence(route`/wiki/api/v2/pages`, { method: 'POST', body: JSON.stringify(body) });
      }
      page = { id: created.id, title: created.title, url: created._links?.base ? `${created._links.base}${created._links.webui}` : null };
    } catch (e) {
      page = { error: e.message };
    }
  }

  for (const item of plan.items) {
    const to = assignments[item.key];
    if (!to) continue;
    const record = {
      from: { accountId: plan.leaver.accountId, displayName: plan.leaver.displayName },
      to: { accountId: to.accountId, displayName: to.displayName, why: to.why || '' },
      awayFrom: plan.awayFrom,
      awayUntil: plan.awayUntil,
      handedOverAt: new Date().toISOString(),
      risk: item.risk,
      riskReasons: item.riskReasons,
      note: item.lastLeaverNote,
      decisions: item.decisions,
      openQuestions: item.openQuestions,
      blockers: item.blockers,
      pageUrl: page?.url || null,
    };
    try {
      if (to.accountId !== plan.leaver.accountId) {
        await jira(route`/rest/api/3/issue/${item.key}/assignee`, { method: 'PUT', body: JSON.stringify({ accountId: to.accountId }) });
      }
      await jira(route`/rest/api/3/issue/${item.key}/properties/${PROPERTY_KEY}`, { method: 'PUT', body: JSON.stringify(record) });
      if (notify !== false) {
        const blocks = [
          p(t('🏃 Baton handover: ', [{ type: 'strong' }]), t(`${plan.leaver.displayName} is away${plan.awayUntil ? ` until ${plan.awayUntil}` : ''}. `), mention(to), t(' now holds this issue.')),
        ];
        if (to.why) blocks.push(p(t(`Why: ${to.why}.`)));
        if (item.lastLeaverNote) blocks.push(p(t('Last note: ', [{ type: 'strong' }]), t(item.lastLeaverNote)));
        if (item.riskReasons.length) blocks.push(p(t('Watch out for: ', [{ type: 'strong' }]), t(item.riskReasons.join('; '))));
        if (page?.url) blocks.push(p(t('Full handover: '), t(page.title, [{ type: 'link', attrs: { href: page.url } }])));
        await jira(route`/rest/api/3/issue/${item.key}/comment`, { method: 'POST', body: JSON.stringify({ body: adfDoc(blocks) }) });
      }
      results.push({ key: item.key, ok: true, to: to.displayName });
    } catch (e) {
      results.push({ key: item.key, ok: false, error: e.message });
    }
  }

  const summary = {
    leaver: plan.leaver,
    awayFrom: plan.awayFrom,
    awayUntil: plan.awayUntil,
    handedOverAt: new Date().toISOString(),
    pageUrl: page?.url || null,
    issues: results.filter((r) => r.ok).map((r) => ({ key: r.key, to: r.to })),
  };
  await kvs.set(`handover:${plan.leaver.accountId}`, summary);
  const index = (await kvs.get('handover-index')) || [];
  await kvs.set('handover-index', [plan.leaver.accountId, ...index.filter((id) => id !== plan.leaver.accountId)].slice(0, 100));

  return { results, page };
}

export async function getIssueHandover(issueKey) {
  try {
    const prop = await jira(route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY_KEY}`);
    return prop?.value || null;
  } catch (e) {
    if (/404/.test(e.message)) return null;
    throw e;
  }
}

export async function listHandovers({ includeFinished = false } = {}) {
  const index = (await kvs.get('handover-index')) || [];
  const today = new Date().toISOString().slice(0, 10);
  const all = (await Promise.all(index.map((id) => kvs.get(`handover:${id}`)))).filter(Boolean);
  return all.filter((h) => includeFinished || !h.awayUntil || h.awayUntil >= today);
}
