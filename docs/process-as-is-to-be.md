# Process: AS-IS vs TO-BE

## AS-IS: manual recruitment administration
```mermaid
flowchart LR
  subgraph Status["Application status (every session)"]
    A1[Search Gmail for<br/>recruitment emails] --> A2[Work out which<br/>application each is about]
    A2 --> A3[Update workbook<br/>and application register]
    A3 --> A4[Calculate deadlines<br/>incl. 'within N days']
    A4 --> A5[Copy deadlines<br/>into calendar]
  end
  subgraph Discovery["Opportunity discovery"]
    B1[Open job-alert emails<br/>from 7 platforms] --> B2[Compare each vacancy with<br/>tracker and applied roles]
    B2 --> B3[Save or skip]
    B4[Remember which employers<br/>to check next] --> B5[Visit career sites]
  end
```
**Pain points:**
- Information was split across four places (workbook, register, inbox, calendar).
- Relative deadlines were calculated by hand.
- The same vacancy was re-read across platforms.
- There was no record of which alerts had already been screened.
- Status changes were easy to miss.

## TO-BE: CareerCore workflow
```mermaid
flowchart LR
  G[(Gmail<br/>read-only)] -->|"scheduled: 5 days/week<br/>+ Mon/Thu research"| R[Email reconciliation<br/>match, classify, extract deadline]
  R -->|clear match| DB[(Tracker database<br/>records, reminders, events)]
  R -->|ambiguous or unmatched| Q[Review item<br/>for the owner]
  J[(Job-alert emails)] --> S[Alert screening<br/>ledger, dedupe, filters, priority]
  S --> DB
  W[Tiered employer<br/>watchlist] --> RS[Mon/Thu research<br/>verify leads, find new roles] --> DB
  DB --> RM[Reminder engine<br/>escalation levels]
  RM -->|employer commitments only| C[(Recruitment<br/>Google Calendar)]
  DB --> UI[Dashboard: Today,<br/>Find jobs, My applications,<br/>Briefings]
  Q --> UI
  UI --> O([Owner reviews,<br/>decides and acts])
```

## What changed
| Activity | AS-IS | TO-BE | Change |
|---|---|---|---|
| Find recruitment emails | Manual Gmail searches | Scheduled queries, fully paged | **Automated** |
| Match email to application | Judgement each time | Requisition ID/URL match, then candidates; ambiguous cases flagged | **Automated**, with exceptions |
| Update status | Edit workbook and Gmail labels | Forward-only updates with evidence and history | **Automated**; labelling **eliminated** |
| Work out deadlines | Read and calculate | Extracted and marked stated or estimated | **Automated** |
| Put deadlines on calendar | Copy by hand | One-way sync of employer commitments, with alerts | **Automated** |
| Read job alerts | Open every email, compare with tracker | Alert ledger, deduplication, profile filters, priority categories | **Automated**; re-reading **eliminated** |
| Decide which employers to check | Memory and ad-hoc lists | Tiered watchlist rotation | **Automated** |
| Workbook, register, inbox and calendar | Four separate places | One dashboard and one briefing | **Consolidated** |
| Apply, reply, accept or decline | Owner | Owner, from a prioritised Today view | **Retained** by design |
