# Architecture and integrations

```mermaid
flowchart TB
  subgraph Sources
    GM[(Gmail<br/>read-only connector)]
    WEB[(Employer career sites<br/>and ATS pages)]
  end
  subgraph Automation["Scheduled automation (Claude Desktop tasks)"]
    D["Daily check<br/>Sun/Tue/Wed/Fri/Sat 17:00<br/>email, reminders, calendar, alert screening"]
    RR["Research runs<br/>Mon/Thu 17:00<br/>deferred alerts, verification, watchlist"]
    M["Manual Run now<br/>check email · sync calendar"]
    RB[["RUNBOOK<br/>business rules"]]
  end
  subgraph Store["Private Artifact database"]
    REC[(records)]
    REMI[(reminders)]
    EV[(events · alert ledger)]
    RUNS[(runs · briefings)]
    META[(meta: profile, system,<br/>coverage, lock)]
  end
  CAL[(Recruitment<br/>Google Calendar)]
  UI["Dashboard (single-file HTML)<br/>Today · Find jobs · My applications · Workspace"]
  OWNER([Owner])

  GM --> D
  GM --> RR
  WEB --> RR
  RB -.governs.-> D
  RB -.governs.-> RR
  RB -.governs.-> M
  D --> Store
  RR --> Store
  M --> Store
  D -->|"commitments only,<br/>guarded calendar ID"| CAL
  M --> CAL
  Store <-->|live subscription| UI
  UI --> OWNER
  CAL --> OWNER
```

## Components
| Component | Role |
|---|---|
| Dashboard (`src/dashboard.html`) | Single-file web app. Subscribes live to the database. Owner edits use version-pinned writes. Briefings are rendered from saved text with no AI regeneration. |
| Scheduled tasks | Natural-language operating procedures executed by Claude on a schedule. Daily runs use a smaller model; research runs are less frequent. |
| RUNBOOK | The business rules every run follows: matching, lifecycle, deadlines, calendar, screening, wording. Excerpts are in `src/automation/`. |
| Artifact database | Collections for records, reminders, events, runs and meta. It is the single source of truth. |
| Calendar guard | A pre-call hook blocks any calendar write not aimed at the allowlisted Recruitment calendar. |

## Integration behaviours
| Concern | Design |
|---|---|
| Idempotency | Each processed email writes `ev-<messageId>`. Each alert writes `ev-alert-<messageId>`. Seen messages are skipped. |
| Completeness | Every query is paged fully. If a page comes back saturated, the date range is split until no slice is saturated. Checkpoints advance only after complete paging. |
| Deferred alerts | Alerts over a run's budget are marked deferred, and the discovery checkpoint stops at the oldest one so the next run picks them up. |
| Concurrency | Lease lock (45 min) is acquired with a pinned write and released only by its holder. The dashboard header shows "Update running" while the lock is held. Writes are version-checked, so an owner edit made while a run is writing can be rejected as a conflict and may need re-applying. |
| Calendar consistency | One event per reminder, keyed by a stable `rc-key`. Due-date changes move the event; completion marks it done. |
| Late runs | A run serves the most recent scheduled slot, so a late catch-up processes the missed slot once instead of skipping it. |
