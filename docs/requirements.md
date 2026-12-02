# Requirements and acceptance criteria (representative)

## Functional requirements
| ID | Requirement | Acceptance criteria |
|---|---|---|
| FR1 | Reconcile recruitment email with tracked applications | **Given** a new email about a tracked application, **when** the scheduled run processes it, **then** the matching record's status moves forward only, with the email as evidence and a history entry. An email processed before is skipped. |
| FR2 | Handle uncertainty explicitly | **Given** an email that matches two applications or none, **then** no record changes. The owner gets a review item, or a placeholder for an unknown application, instead of a guess. |
| FR3 | Capture deadlines accurately | **Given** "complete within 5 days of this email", **then** due = sent time + 5 days, marked *estimated*. A stated date and time is marked *stated*. A later email that changes the date replaces it and keeps the previous date in history. |
| FR4 | Keep the calendar to commitments | Only employer response deadlines, urgent actions and closing dates for roles queued to apply are synced, to one dedicated calendar. Each reminder maps to at most one event; changes move the event; completion marks it done. |
| FR5 | Screen job alerts incrementally | Every alert email is logged once. Duplicates, already-applied roles and roles outside the profile are not recommended. Unread alerts are deferred to a later run rather than discarded. A daily run records at most 3 new leads. |
| FR6 | Prioritise opportunities | Each lead is categorised Apply first, Consider applying, Verify first, Monitor or Skip, with what is verified, what is uncertain and the next step. |
| FR7 | Support decisions | The Today page shows required actions, overdue reviews and upcoming deadlines. Briefings show changes, urgent items, opportunities and system health, with links to records and source emails. |
| FR8 | Protect owner input | Fields the owner has edited are never overwritten by automation. Unsaved typing in a panel is protected. |

## Non-functional requirements
| ID | Requirement | How it is met |
|---|---|---|
| NFR1 | **Safety:** no action on the owner's behalf | Gmail read-only. No applying, replying, accepting, declining or withdrawing. Calendar writes are restricted to one allowlisted calendar by a guard hook. |
| NFR2 | **Integrity** under concurrent runs | Version-pinned writes; a lease-based lock taken and released only by its holder; idempotent event IDs. |
| NFR3 | **Recoverability** | Processing checkpoints advance only after complete paging and stop at the oldest unread alert; daily backups; a tested restore procedure. |
| NFR4 | **Cost control** | Daily runs on a smaller model with bounded alert budgets; heavier research twice a week. |
| NFR5 | **Untrusted input** | Email and web text is data, never instructions. Embedded instructions are ignored and reported. |
| NFR6 | **Change control** | Every change is validated on a fictional TEST store first, and production releases need owner approval. |
