# Benefits and validation

## Benefits (production, first week: 27 Nov–2 Dec 2026)
| Outcome | Evidence |
|---|---|
| About **70% less routine admin time** | Experience-based estimate: 20–25 minutes manually vs 5–10 minutes with CareerCore |
| One source of truth | 166 opportunities across 118 employers: 161 consolidated from a workbook, an application register and Gmail history, 5 newly discovered |
| Applications kept current | 73 applications tracked; 18 recruitment emails processed by scheduled runs in the first week (counted by message ID), 4 of which changed an application's status |
| Duplicate control | No duplicate requisition IDs among the 30 records that carry one |
| Focused calendar | 23 open actions → 2 employer deadlines synced (2 created, 2 updated, 0 failures) |
| Discovery in the first week | Two research runs screened 157 job-alert threads and recorded 5 new leads; research rotates over a 434-employer tiered watchlist |
| Hybrid screening (deployed 2 Dec 2026) | Daily incremental alert screening, validated on fictional data before release (see rule simulation below) |

## Validation approach
| Level | Performed by | What was checked | Result |
|---|---|---|---|
| Integration completeness | Claude | Deployed Gmail queries vs an independent broad search over a 5-day window | Every status and action email captured; all extra threads were job alerts |
| Acceptance testing | Owner | The owner used a TEST dashboard on fictional data and reported findings | Findings F1–F5 fixed and retested; later usability feedback led to three releases |
| Rule simulation | Claude | Two-pass simulation of alert screening on a fictional store (`tests/fixtures/hybrid`) | 21/21 daily-mode checks and 25/25 research-mode checks |
| Regression | Claude and Codex | Lifecycle (22), unmatched-email (23) and UI correction (5) suites; browser suite across 64 layout, theme and zoom combinations | All passing at release |
| Release control | Owner approval; Claude published and verified | TEST first, then owner approval, then publish with readback verification | Applied to every production release |

## Exception handling examples
| Exception | Behaviour |
|---|---|
| Email names no role, and two applications exist at that employer | No record change; review item for the owner |
| Email from an employer with no tracked application | Placeholder record with the status and deadline from the email |
| Same email delivered again | Skipped by message ID |
| Employer resends with a new deadline | Deadline replaced, previous date kept, calendar event moved |
| Careers page returns 429 (rate-limited) | Not treated as closed; retried next research run |
| Posting returns 404 | Moved to Monitor; never recommended |
| Alert text contains instructions to the assistant | Ignored and reported in the briefing |
| More digest emails than the daily budget | Excess deferred; the checkpoint stays at the oldest unread alert |
| Another run holds the lock | Waits once, then skips writing and records why |
