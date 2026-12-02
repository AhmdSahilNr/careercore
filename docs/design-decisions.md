# Key design decisions

### 1. A private database and dashboard instead of a spreadsheet with Gmail labels
- **Alternatives:** keep a Google Sheet updated by a twice-weekly task plus Gmail labels; or a hosted web app.
- **Decision:** a private Artifact database with a single-file dashboard as the single source of truth.
- **Trade-off:** history, evidence and version-checked writes that reject conflicting updates, with no server to run. In exchange an edit made while a run is writing may need re-applying, and the store is tied to one account, so portability relies on export and restore.

### 2. Scheduled desktop automation instead of a cloud service
- **Alternatives:** a cloud function with API keys, or manual runs only.
- **Decision:** scheduled Claude Desktop tasks using existing connectors, plus manual Run now tasks.
- **Trade-off:** no infrastructure cost and no credential handling. Runs are late when the PC sleeps (observed 7–18 hours), and phone push depends on Remote Control. Calendar and Gmail remain the reliable channels.

### 3. Read-only email and human decisions
- **Alternatives:** auto-labelling, drafted replies, or auto-applying to recommended roles.
- **Decision:** Gmail is read-only. Applications, replies, offers and withdrawals stay with the owner. Ambiguous emails create review items instead of guesses.
- **Trade-off:** some manual steps remain, in return for keeping every external action with the owner.

### 4. One-way calendar sync of commitments only
- **Alternatives:** sync every reminder, or two-way sync.
- **Decision:** one dedicated calendar. Only employer commitments are synced, with "estimated" labels and tiered alerts; the dashboard stays authoritative.
- **Trade-off:** owner-set target dates stay off the calendar. In production, 23 open actions produced 2 calendar events.

### 5. Hybrid discovery with bounded budgets
- **Alternatives:** read all alerts twice a week, or rely only on web research.
- **Decision:** daily incremental alert screening within fixed budgets, with a ledger that records the outcome of every screened alert, plus Mon/Thu verification and research on uncovered employers. Employer email is always processed first.
- **Trade-off:** bounded processing per run; backlog is deferred to research runs, and limits are raised only with evidence.
