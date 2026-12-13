---
name: pr-lifecycle
description: Create, verify, review, update, and report pull requests for agent workstreams.
---

# Pull request lifecycle

## Creation

- Create one branch and one PR per independent workstream.
- Branch names use the pattern `<agent>/<topic>`.
- PR title summarizes the user-visible or architectural change.
- PR body states scope, changed surfaces, test plan, local limitations, and follow-ups.
- Open the PR as draft until tests, self-review, and required checks pass.
- Mark ready for review only after verification is complete.

## Verification

- Run `npm ci`, `npm test`, and `npm run build`.
- Report exact failures and rerun affected checks after fixes.
- Do not mark a PR ready while a known requirement or reviewer finding remains unresolved.

## Review

- The reviewer agent inspects the PR diff, not only the working tree.
- Findings include file/line references and user-impact explanation.
- The implementation agent fixes findings on the same branch.
- The reviewer repeats review after material changes.

## Merge and handoff

- Never merge a PR autonomously without explicit repository policy or user approval.
- If merge is approved, preserve merge controls and delete only the temporary feature branch.
- The orchestrator links the PR and summarizes what is ready, blocked, or still running.
