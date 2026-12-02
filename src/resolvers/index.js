/**
 * Resolvers called from the UI Kit frontends (global page + issue panel) via invoke().
 */
import Resolver from '@forge/resolver';
import { getMyself, buildPlan, applyHandover, listSpaces, getIssueHandover, listHandovers } from '../lib/baton';

const resolver = new Resolver();

resolver.define('init', async ({ context }) => {
  const [me, spaces, active] = await Promise.all([getMyself(), listSpaces(), listHandovers()]);
  return { me, spaces, active, siteUrl: context.siteUrl };
});

resolver.define('buildPlan', async ({ payload }) => {
  if (!payload.accountId) throw new Error('Pick the person who is leaving.');
  return buildPlan(payload);
});

resolver.define('applyHandover', async ({ payload, context }) => {
  return applyHandover({ ...payload, siteUrl: context.siteUrl });
});

resolver.define('getIssueHandover', async ({ context }) => {
  const key = context.extension?.issue?.key;
  return key ? getIssueHandover(key) : null;
});


export const handler = resolver.getDefinitions();
