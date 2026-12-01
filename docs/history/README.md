# docs/history

Records that are no longer instructions, kept because the reasoning in them is still worth having.

Nothing here describes the current system. For that, read
[`../deployment.md`](../deployment.md) and [`../deployment-runbook.md`](../deployment-runbook.md).

| File | What it records | Why it is kept |
|---|---|---|
| [`s0029-rollout.md`](s0029-rollout.md) | Sequencing the first non-additive migration across the API, the schema and the websites | The only worked example of an ordering where no single order is consistent at once. Needed again the next time a migration is not additive |
| [`msg91-integration.md`](msg91-integration.md) | The SMS gateway before HYONWEB, and its settings | The accepted-but-undelivered failure it documents applies to any SMS gateway, and is why the current adapter requires a campaign id |

These came out of `docs/deployment.md` when it was rewritten as a current QA guide. They were moved
rather than deleted: the document had become three things at once — a plan, a runbook and a history —
and the title claimed nothing was provisioned long after it was.

Other documents in `docs/` are also point-in-time records rather than current state, and have not
been moved: `REPAIR_STATUS.md`, `original-ui-parity-plan.md`, `staff-consolidation-plan.md` and
`hyderabad-taxonomy-draft.md`. Moving them was not part of this change.
