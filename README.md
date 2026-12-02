# Baton – hand over your work before you leave

Baton is an Atlassian Forge app for Jira (with Confluence) that turns the context a person carries in their head into a handover the team can actually use — before they go on vacation, parental leave, military service, or leave the company.

Built for **Codegeist 2026** (Apps for Software Teams).

## What it does

1. **Who & when** – pick the person who is leaving and their return date.
2. **Review plan** – Baton reads every open issue assigned to that person (comments, changelog, watchers, reporter, issue links) and their recent Confluence pages, then shows:
   - a **risk level per issue** with plain-language reasons: due while away, blocked by another issue, unanswered questions, no recent note, nobody else has touched it;
   - a **recommended successor per issue** and *why* (comments, edits, @mentions, reporter, watching), with a workload penalty so one colleague does not get everything;
   - **decisions** extracted from comments ("Decided…", "agreed", "going with…") and **questions still waiting for an answer**.
3. **Hand over** – one click reassigns the issues, leaves a context comment on each (with an @mention of the new owner), stores the handover record on the issue (issue property), and publishes a **Confluence handover page**.
4. **Issue panel** – the new owner sees the handover right on the issue: previous owner, last note, what to watch out for, decisions, open questions, link to the page.
5. **Rovo agent + MCP** – a Rovo agent ("Baton") with four actions (`get-issue-handover`, `find-context-holder`, `draft-my-handover`, `list-active-handovers`), also exposed as tools through the Atlassian MCP server (`rovo:mcp`).

The analysis is deterministic (no LLM calls), so it is fast, explainable and free to run.

## Forge modules

| Module | Purpose |
|---|---|
| `jira:globalPage` | Baton page (Apps › Baton) |
| `jira:issuePanel` | Handover record on each issue |
| `rovo:agent` + 4 × `action` | Conversational access to handovers |
| `rovo:mcp` | Same actions as MCP tools |

Scopes: `read:jira-work`, `write:jira-work`, `read:jira-user`, `storage:app`, `read:page:confluence`, `write:page:confluence`, `read:space:confluence`, `search:confluence`. All product calls use `asUser()`, so Baton only sees and changes what the current user is allowed to.

## Install (judges)

1. Open the installation link from the Devpost submission and install Baton on your Jira site (and Confluence, for the handover page).
2. In Jira go to **Apps › Baton – handover before you leave**.
3. Pick a person who has open issues assigned, set a "Back on" date, and press **Build handover plan**.
4. Optionally choose a Confluence space and press **Hand over**. (This reassigns issues and adds comments – use a test project.)
5. Open any handed-over issue and open the **Baton handover** panel from the issue's app actions.

## Develop

```bash
npm install
forge deploy -e development
forge install --site <your-site>.atlassian.net --product jira -e development
forge install --site <your-site>.atlassian.net --product confluence -e development
```

## License

MIT – see [LICENSE](LICENSE).
