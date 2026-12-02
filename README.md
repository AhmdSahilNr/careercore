<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/careercore-logo-dark.svg">
    <img src="assets/brand/careercore-logo.svg" alt="CareerCore" width="360">
  </picture>
</p>

<h1 align="center">CareerCore — Career Intelligence &amp; Workflow Automation</h1>

<p align="center"><b>A personal career intelligence hub that consolidates job-search information, screens opportunities against my career context, and automates routine application administration. It cuts job-search admin time by approximately 70% (experience-based estimate).</b></p>

<p align="center"><a href="https://ahmdsahilnr.github.io/careercore/demo/"><b>▶ Open the live demo</b></a> · fictional data, no login</p>

![CareerCore Today view: required actions, reviews and upcoming deadlines](assets/screenshots/today.png)

## The problem
An active internship and graduate search creates more information than one person can track reliably:
- status emails;
- assessment and interview deadlines;
- job alerts from several platforms;
- employer research.

It was spread across a spreadsheet, an application register, the inbox and the calendar. Deadlines like "within 7 days of this email" were worked out by hand, the same vacancies were re-read on different platforms, and status changes were easy to miss.

## What CareerCore is
CareerCore is a personal decision-support and workflow automation system for an individual job seeker. It is not a recruiter ATS, an employer platform or an auto-apply bot.

It helps with five things:
- **Consolidate** job alerts, employer research and application records into one source of truth.
- **Personalise** opportunity screening using career objectives, eligibility, preferences and application history.
- **Recommend** and prioritise opportunities by development potential, not job title or employer prestige.
- **Manage** applications, deadlines, follow-ups and reapplication monitoring.
- **Automate** routine administration: reading recruitment email, updating statuses, extracting deadlines and syncing commitments to a calendar.

Decisions stay with the user: applying, replying and accepting or declining offers are never automated.

## Key capabilities
| Capability | What it does |
|---|---|
| Email reconciliation | Reads recruitment email (read-only) on a schedule, matches each message to the right application, updates status forward-only with evidence, and extracts stated or estimated deadlines. Ambiguous cases become a review item. |
| Opportunity screening | Screens job alerts incrementally: removes duplicates and roles already applied for, applies profile and eligibility rules, and sorts leads into Apply first, Consider, Verify first or Monitor. |
| Career context | One configurable profile of objectives, target role families, eligibility and constraints drives every screening and ranking decision. |
| Deadline management | Reminders escalate as dates approach; genuine employer commitments sync one-way to a dedicated Google Calendar. |
| Decision support | A Today view of what needs attention, opportunity and application views, and formatted daily and research briefings. |

<table>
  <tr>
    <th width="50%">Find jobs</th>
    <th width="50%">My applications</th>
  </tr>
  <tr>
    <td width="50%"><img src="assets/screenshots/recommendations.png" alt="Recommended opportunities" width="100%"></td>
    <td width="50%"><img src="assets/screenshots/applications.png" alt="Application tracking" width="100%"></td>
  </tr>
  <tr>
    <th width="50%">Research briefing</th>
    <th width="50%">Dark mode</th>
  </tr>
  <tr>
    <td width="50%"><img src="assets/screenshots/briefing.png" alt="Formatted research briefing" width="100%"></td>
    <td width="50%"><img src="assets/screenshots/today-dark.png" alt="Today in dark mode" width="100%"></td>
  </tr>
</table>

<p align="center">
  <img src="assets/screenshots/mobile-light.png" alt="CareerCore on mobile, light mode" width="250">
  &nbsp;&nbsp;
  <img src="assets/screenshots/mobile-dark.png" alt="CareerCore on mobile, dark mode" width="250">
  <br><sub>Mobile, light and dark</sub>
</p>

## Why it is useful
- **Less admin:** about 70% less time on routine job-search administration (20–25 minutes manually vs 5–10 minutes with CareerCore).
- **Designed to reduce missed commitments:** employer deadlines are extracted, labelled stated or estimated, and placed on the calendar.
- **Designed to reduce duplicate and irrelevant applications:** new opportunities are checked against records already tracked or applied for.
- **Better decisions:** opportunities are ranked on responsibilities, learning potential and career fit, so the time saved goes into applications and interview preparation.

## My contribution
I designed and directed CareerCore end to end; the implementation was built under my direction with AI coding assistants, Claude Code (Anthropic) and OpenAI Codex.
- **Requirements:** defined the scope and guardrails: read-only email, all applications and replies kept with the user, one dedicated calendar, approval before production changes.
- **Business rules:**
  - an evidence-based status lifecycle;
  - stated vs estimated deadlines;
  - rejection handling based on how far an application had progressed;
  - duplicate and ambiguity rules.
- **Process redesign:** replaced four separate tools with one workflow and scoped the calendar to genuine commitments.
- **Exception handling:** ambiguous emails go to review, unknown employers become placeholders, owner-edited fields are protected, and instructions embedded in emails are ignored.
- **Integration decisions:** Gmail read-only, one-way calendar sync, desktop scheduling instead of a hosted service, and a smaller model for daily runs.
- **Opportunity discovery:** redesigned job-alert handling into daily incremental screening, with employer email always first and alerts over the daily budget deferred to a later run instead of discarded.
- **Acceptance testing:** personally tested the dashboard in a fictional TEST environment, reported the usability and data issues that were then fixed, and approved each production release. Automated regression and simulation testing was run by Claude and Codex.

## How it works
```mermaid
flowchart LR
  GM[(Gmail · read-only)] --> T[Scheduled AI runs<br/>daily checks + twice-weekly research]
  P[(Career profile)] --> T
  T --> DB[(Private database<br/>applications · opportunities · reminders)]
  T -->|employer commitments| CAL[(Google Calendar)]
  DB <--> UI[CareerCore dashboard]
  UI --> U([User decides and acts])
```
Scheduled AI runs follow a written rulebook. Emails are recorded by message ID so they are not processed twice, runs take a time-limited lock so two runs do not write at the same time, and calendar events are keyed to avoid duplicates.

| Before | After |
|---|---|
| Search the inbox and update a spreadsheet by hand | Recruitment email reconciled automatically, with evidence |
| Calculate deadlines and copy them to a calendar | Deadlines extracted, labelled and synced |
| Re-read job alerts across platforms | Incremental screening with deduplication and priorities |
| Four tools: workbook, register, inbox, calendar | One dashboard and one briefing |

**More detail:**
- [Process: AS-IS vs TO-BE](docs/process-as-is-to-be.md)
- [Requirements and acceptance criteria](docs/requirements.md)
- [Business rules and decision tables](docs/business-rules.md)
- [Architecture and integrations](docs/architecture.md)
- [Design decisions](docs/design-decisions.md)
- [Benefits and validation](docs/benefits-and-validation.md)

## Technologies
- **AI automation and implementation:** Claude Code and Claude Desktop scheduled tasks (Anthropic); OpenAI Codex.
- **Integrations:** Gmail and Google Calendar connectors.
- **Data and front end:** a private Artifact database; a single-file HTML, CSS and JavaScript dashboard.
- **Testing:** Node.js regression suites and headless Microsoft Edge browser tests, run by Claude and Codex; owner acceptance testing.
- **Documentation and hosting:** Mermaid diagrams and GitHub Pages.

## Repository
| Path | Contents |
|---|---|
| `src/dashboard.html` | The CareerCore dashboard (single file, no build step) |
| `src/automation/` | Rule excerpts: alert screening, unmatched-email handling, calendar guard |
| `demo/` | Static demo: the real dashboard with an in-browser fictional database |
| `docs/` | Process, requirements, business rules, architecture, decisions, benefits and validation |
| `tests/`, `scripts/` | Regression suites with fictional fixtures; demo build, preview and screenshot tools |
| `assets/` | Logo, favicon and screenshots |

**Run locally** (Node.js 22+):
```bash
npm test             # regression suites
npm run build:demo   # rebuild the demo from src/dashboard.html
npm run demo         # serve the demo at http://localhost:4321
```

All data in this repository is fictional. Personal records, correspondence and account details are not included.
