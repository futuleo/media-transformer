---
name: code-review
description: Review implementation diffs for correctness, security, privacy, and contract violations.
---

# Code review

Review only high-confidence bugs and requirement violations:

- provider privacy or credential leakage;
- SQLite state corruption or missing transactions;
- timestamp and evidence range errors;
- API/core boundary leaks;
- React FSD dependency violations;
- missing cancellation/resume behavior;
- broken output schemas or silent fallback behavior.

Do not report trivial style issues. State file and line references with each finding.
