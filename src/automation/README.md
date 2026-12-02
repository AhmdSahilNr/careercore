# Automation rule excerpts

The scheduled runs follow a written rulebook. These files are representative excerpts, with account-specific values removed:

| File | Purpose |
|---|---|
| `hybrid-discovery-rules.md` | Job-alert screening: alert ledger, triage and budgets, deduplication and filters, priority categories, discovery counts |
| `unmatched-email-rule.md` | Handling recruitment emails that match no tracked application |
| `calendar-guard.ps1` | Pre-call hook that blocks calendar writes not aimed at the allowlisted Recruitment calendar |
| `calendar-allowlist.example.txt` | Allowlist format; replace with your own calendar ID |
