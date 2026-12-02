/**
 * Baton global page (Jira > Apps > Baton).
 * Step 1: who is leaving and when.  Step 2: review the generated plan.  Step 3: hand over.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Stack, Inline, Heading, Text, Strong, Em, Button, LoadingButton, DatePicker, UserPicker, Label,
  Select, Lozenge, Badge, DynamicTable, SectionMessage, Spinner, Checkbox, Link, List, ListItem,
  ProgressTracker, Tabs, TabList, Tab, TabPanel, EmptyState, User, Tooltip, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const RISK_APPEARANCE = { high: 'removed', medium: 'moved', low: 'success' };
const card = xcss({ padding: 'space.200', borderRadius: 'border.radius.200', backgroundColor: 'elevation.surface.sunken' });
const statBox = xcss({ padding: 'space.150', borderRadius: 'border.radius.200', backgroundColor: 'color.background.neutral', minWidth: '130px' });

const Stat = ({ label, value, appearance }) => (
  <Box xcss={statBox}>
    <Stack space="space.050">
      <Text size="small">{label}</Text>
      <Inline><Badge appearance={appearance || 'default'} max={999}>{value}</Badge></Inline>
    </Stack>
  </Box>
);

const App = () => {
  const [boot, setBoot] = useState(null);
  const [error, setError] = useState(null);
  const [leaverId, setLeaverId] = useState(null);
  const [awayFrom, setAwayFrom] = useState(new Date().toISOString().slice(0, 10));
  const [awayUntil, setAwayUntil] = useState('');
  const [plan, setPlan] = useState(null);
  const [building, setBuilding] = useState(false);
  const [assign, setAssign] = useState({}); // issueKey -> { accountId, displayName, why } | null
  const [spaceId, setSpaceId] = useState(null);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    invoke('init')
      .then((b) => {
        setBoot(b);
        setLeaverId(b.me.accountId);
        if (b.spaces[0]) setSpaceId(b.spaces[0].id);
      })
      .catch((e) => setError(e.message));
  }, []);

  const build = async () => {
    setBuilding(true);
    setError(null);
    setResult(null);
    try {
      const p = await invoke('buildPlan', { accountId: leaverId, awayFrom, awayUntil: awayUntil || null });
      setPlan(p);
      const a = {};
      p.items.forEach((i) => { a[i.key] = i.successor; });
      setAssign(a);
    } catch (e) {
      setError(e.message);
    }
    setBuilding(false);
  };

  const apply = async () => {
    setApplying(true);
    setError(null);
    try {
      setResult(await invoke('applyHandover', { plan, assignments: assign, spaceId }));
    } catch (e) {
      setError(e.message);
    }
    setApplying(false);
  };

  if (!boot && !error) return <Spinner label="Loading Baton" />;

  const step = result ? 2 : plan ? 1 : 0;
  const steps = [
    { id: 'who', label: 'Who & when', percentageComplete: step > 0 ? 100 : 0, status: step === 0 ? 'current' : 'visited' },
    { id: 'review', label: 'Review plan', percentageComplete: step > 1 ? 100 : 0, status: step === 1 ? 'current' : step > 1 ? 'visited' : 'unvisited' },
    { id: 'handover', label: 'Hand over', percentageComplete: step > 1 ? 100 : 0, status: step === 2 ? 'current' : 'unvisited' },
  ];

  const people = (i) => {
    const opts = [...(i.successor ? [i.successor] : []), ...i.alternatives].map((c) => ({
      label: c.displayName, value: c.accountId, user: c,
    }));
    return [...opts, { label: 'Keep with current owner', value: '__keep' }, { label: 'Skip this issue', value: '__skip' }];
  };

  const rows = (plan?.items || []).map((i) => {
    const chosen = assign[i.key];
    const opts = people(i);
    const current = chosen ? opts.find((o) => o.value === chosen.accountId) || opts.find((o) => o.value === '__keep') : opts.find((o) => o.value === '__skip');
    return {
      key: i.key,
      cells: [
        { key: 'issue', content: (
          <Stack space="space.050">
            <Link href={`${boot.siteUrl}/browse/${i.key}`} openNewTab>{i.key}</Link>
            <Text>{i.summary}</Text>
            <Inline space="space.050"><Lozenge>{i.status}</Lozenge>{i.duedate ? <Lozenge appearance={i.dueWhileAway ? 'removed' : 'default'}>due {i.duedate}</Lozenge> : null}</Inline>
          </Stack>) },
        { key: 'risk', content: (
          <Stack space="space.050">
            <Lozenge appearance={RISK_APPEARANCE[i.risk]} isBold>{i.risk}</Lozenge>
            {i.riskReasons.map((r) => <Text key={r} size="small">• {r}</Text>)}
          </Stack>) },
        { key: 'note', content: <Text size="small">{i.lastLeaverNote ? <Em>“{i.lastLeaverNote}”</Em> : 'No note yet — add one before you go.'}</Text> },
        { key: 'to', content: (
          <Stack space="space.050">
            <Select
              options={opts}
              value={current}
              onChange={(o) => setAssign({
                ...assign,
                [i.key]: o.value === '__skip' ? null : o.value === '__keep'
                  ? { accountId: plan.leaver.accountId, displayName: plan.leaver.displayName, why: 'kept' }
                  : { accountId: o.user.accountId, displayName: o.user.displayName, why: o.user.why },
              })}
            />
            {chosen?.why && chosen.why !== 'kept' ? <Text size="small">Why: {chosen.why}</Text> : null}
            {!i.successor && !chosen ? <Lozenge appearance="removed">needs an owner</Lozenge> : null}
          </Stack>) },
      ],
    };
  });

  const selectedCount = Object.values(assign).filter(Boolean).length;
  const spaceOptions = (boot?.spaces || []).map((s) => ({ label: `${s.name} (${s.key})`, value: s.id }));

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Text>Going on leave, vacation or military service? Baton reads your open Jira work and hands it over with the context that usually leaves with you — notes, decisions, open questions, and who else knows the work.</Text>
      </Stack>
      <ProgressTracker items={steps} />

      {error ? <SectionMessage appearance="error" title="Something went wrong"><Text>{error}</Text></SectionMessage> : null}

      <Box xcss={card}>
        <Stack space="space.200">
          <Heading as="h3">1. Who is leaving, and when?</Heading>
          <Inline space="space.300" shouldWrap alignBlock="end">
            <Box xcss={xcss({ minWidth: '260px' })}>
              <UserPicker label="Person leaving" name="leaver" defaultValue={boot.me.accountId} onChange={(u) => setLeaverId(u?.id || null)} />
            </Box>
            <Stack space="space.050"><Label labelFor="from">Away from</Label><DatePicker id="from" value={awayFrom} onChange={setAwayFrom} /></Stack>
            <Stack space="space.050"><Label labelFor="until">Back on</Label><DatePicker id="until" value={awayUntil || undefined} placeholder="Pick a date" onChange={setAwayUntil} /></Stack>
            <LoadingButton appearance="primary" isLoading={building} isDisabled={!leaverId} onClick={build}>Build handover plan</LoadingButton>
          </Inline>
          {boot.active?.length ? (
            <Text size="small">Currently away: {boot.active.map((h) => `${h.leaver.displayName}${h.awayUntil ? ` (until ${h.awayUntil})` : ''}`).join(', ')}</Text>
          ) : null}
        </Stack>
      </Box>

      {plan ? (
        <Stack space="space.200">
          <Heading as="h3">2. Review {plan.leaver.displayName}'s handover</Heading>
          <Inline space="space.150" shouldWrap>
            <Stat label="Open issues" value={plan.stats.total} />
            <Stat label="High risk" value={plan.stats.high} appearance={plan.stats.high ? 'important' : 'default'} />
            <Stat label="No one else knows it" value={plan.stats.noSuccessor} appearance={plan.stats.noSuccessor ? 'important' : 'default'} />
            <Stat label="Colleagues involved" value={plan.stats.people} appearance="primary" />
            <Stat label="Decisions found" value={plan.decisions.length} appearance="added" />
          </Inline>

          {plan.items.length === 0 ? (
            <EmptyState header="Nothing to hand over" description="No open issues are assigned to this person." />
          ) : (
            <Tabs id="plan-tabs">
              <TabList>
                <Tab>Issues ({plan.items.length})</Tab>
                <Tab>Decisions ({plan.decisions.length})</Tab>
                <Tab>Open questions ({plan.items.reduce((n, i) => n + i.openQuestions.length, 0)})</Tab>
                <Tab>Documents ({plan.pages.length})</Tab>
              </TabList>
              <TabPanel>
                <Box xcss={xcss({ paddingTop: 'space.150', width: '100%' })}>
                  <DynamicTable
                    head={{ cells: [
                      { key: 'issue', content: 'Issue', width: 26 },
                      { key: 'risk', content: 'Risk', width: 22 },
                      { key: 'note', content: 'Last note from owner', width: 24 },
                      { key: 'to', content: 'Hand over to', width: 28 },
                    ] }}
                    rows={rows}
                  />
                </Box>
              </TabPanel>
              <TabPanel>
                <Box xcss={xcss({ paddingTop: 'space.150' })}>
                  {plan.decisions.length ? (
                    <List type="unordered">
                      {plan.decisions.map((d, n) => <ListItem key={n}><Strong>{d.issueKey}</Strong> — {d.text} <Em>({d.by}, {String(d.at).slice(0, 10)})</Em></ListItem>)}
                    </List>
                  ) : <Text>No decisions found in comments. Tip: write "Decided: …" in comments so Baton can keep them.</Text>}
                </Box>
              </TabPanel>
              <TabPanel>
                <Box xcss={xcss({ paddingTop: 'space.150' })}>
                  <List type="unordered">
                    {plan.items.flatMap((i) => i.openQuestions.map((q, n) => (
                      <ListItem key={`${i.key}-${n}`}><Strong>{i.key}</Strong> — {q.text} <Em>({q.by})</Em></ListItem>
                    )))}
                  </List>
                </Box>
              </TabPanel>
              <TabPanel>
                <Box xcss={xcss({ paddingTop: 'space.150' })}>
                  {plan.pages.length ? (
                    <List type="unordered">
                      {plan.pages.map((pg, n) => <ListItem key={n}>{pg.url ? <Link href={pg.url} openNewTab>{pg.title}</Link> : pg.title}</ListItem>)}
                    </List>
                  ) : <Text>No Confluence pages edited in the last 90 days.</Text>}
                </Box>
              </TabPanel>
            </Tabs>
          )}

          {plan.items.length ? (
            <Box xcss={card}>
              <Stack space="space.150">
                <Heading as="h3">3. Hand over</Heading>
                <Text>Baton will reassign {selectedCount} issue{selectedCount === 1 ? '' : 's'}, leave a context comment on each, save the handover on the issue, and publish one Confluence page.</Text>
                <Inline space="space.200" alignBlock="end" shouldWrap>
                  <Box xcss={xcss({ minWidth: '280px' })}>
                    <Label labelFor="space">Publish handover page in</Label>
                    <Select id="space" options={spaceOptions} value={spaceOptions.find((o) => o.value === spaceId)} onChange={(o) => setSpaceId(o?.value || null)} isClearable placeholder="Don't publish a page" />
                  </Box>
                  <LoadingButton appearance="primary" isLoading={applying} isDisabled={!selectedCount || !!result} onClick={apply}>Hand over {selectedCount} issue{selectedCount === 1 ? '' : 's'}</LoadingButton>
                </Inline>
              </Stack>
            </Box>
          ) : null}

          {result ? (
            <SectionMessage appearance={result.results.every((r) => r.ok) ? 'success' : 'warning'} title="Baton passed">
              <Stack space="space.100">
                <Text>{result.results.filter((r) => r.ok).length} issue(s) handed over: {result.results.filter((r) => r.ok).map((r) => `${r.key} → ${r.to}`).join(', ')}</Text>
                {result.results.filter((r) => !r.ok).map((r) => <Text key={r.key}>{r.key}: {r.error}</Text>)}
                {result.page?.url ? <Link href={result.page.url} openNewTab>Open the handover page in Confluence</Link> : null}
                {result.page?.error ? <Text>Confluence page failed: {result.page.error}</Text> : null}
                <Text size="small">Ask the Baton agent in Rovo: “Why is {result.results[0]?.key} like this?”</Text>
              </Stack>
            </SectionMessage>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
