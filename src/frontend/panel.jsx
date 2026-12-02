/**
 * Baton issue panel: shows the handover record saved on this issue, so the new owner
 * sees the previous owner's note, decisions and open questions right where they work.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Stack, Inline, Text, Strong, Em, Lozenge, List, ListItem, Link, Spinner, SectionMessage, Heading } from '@forge/react';
import { invoke } from '@forge/bridge';

const RISK = { high: 'removed', medium: 'moved', low: 'success' };

const Panel = () => {
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    invoke('getIssueHandover')
      .then((h) => setState({ loading: false, h }))
      .catch((e) => setState({ loading: false, error: e.message }));
  }, []);

  if (state.loading) return <Spinner label="Loading handover" />;
  if (state.error) return <SectionMessage appearance="error"><Text>{state.error}</Text></SectionMessage>;
  const h = state.h;
  if (!h) return <Text>No handover on this issue. Use Apps &gt; Baton before you go on leave.</Text>;

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text><Strong>{h.from.displayName}</Strong> → <Strong>{h.to.displayName}</Strong></Text>
        <Lozenge appearance={RISK[h.risk]} isBold>{h.risk} risk</Lozenge>
      </Inline>
      <Text size="small">Away {h.awayFrom}{h.awayUntil ? ` → back ${h.awayUntil}` : ''} · handed over {String(h.handedOverAt).slice(0, 10)}{h.to.why ? ` · chosen because: ${h.to.why}` : ''}</Text>
      {h.note ? <Text><Em>“{h.note}”</Em></Text> : null}
      {h.riskReasons?.length ? (
        <Stack space="space.050"><Heading as="h5">Watch out for</Heading><List type="unordered">{h.riskReasons.map((r) => <ListItem key={r}>{r}</ListItem>)}</List></Stack>
      ) : null}
      {h.decisions?.length ? (
        <Stack space="space.050"><Heading as="h5">Decisions already made</Heading><List type="unordered">{h.decisions.map((d, n) => <ListItem key={n}>{d.text} <Em>({d.by})</Em></ListItem>)}</List></Stack>
      ) : null}
      {h.openQuestions?.length ? (
        <Stack space="space.050"><Heading as="h5">Still unanswered</Heading><List type="unordered">{h.openQuestions.map((q, n) => <ListItem key={n}>{q.text} <Em>({q.by})</Em></ListItem>)}</List></Stack>
      ) : null}
      {h.pageUrl ? <Link href={h.pageUrl} openNewTab>Full handover page</Link> : null}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <Panel />
  </React.StrictMode>
);
