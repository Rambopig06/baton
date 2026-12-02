# Baton – Privacy Policy

_Last updated: 2 December 2026_

Baton is a Forge app that runs entirely on Atlassian's Forge platform. It has no external servers and sends no data outside Atlassian.

## What Baton reads
When a user builds a handover plan, Baton reads – with that user's own permissions – the open Jira issues assigned to the selected person (summary, status, priority, due date, comments, change history, watchers, reporter, issue links) and the titles of Confluence pages that person edited in the last 90 days.

## What Baton stores
When a user hands over work, Baton stores, inside the customer's Atlassian site:
- a handover record on each issue (Jira issue property `baton.handover`): previous and new owner (account ID and display name), dates, risk reasons, the last note, decisions and open questions taken from the issue's comments;
- a short summary per person in Forge app storage (account ID, display name, dates, issue keys, handover page link);
- a Confluence page and a Jira comment created on the user's behalf.

## What Baton does not do
- No data leaves Atlassian; Baton has no egress and calls no external services or AI models.
- No tracking, analytics, advertising or sale of data.

## Retention and deletion
Data lives in the customer's site and Forge storage. Deleting the issue property, page or comment removes it; uninstalling the app removes Forge app storage according to Atlassian's Forge data policies.

## Contact
Questions: open an issue in the project's GitHub repository.
