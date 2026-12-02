# Spec: unmatched recruitment emails (placeholder + urgency)
**Status:** agreed (D1–D4 defaults; review decisions A–C) | 27 Nov 2026 | Owner decision: "Placeholder + urgency"
**Applies to:** email step of `RUNBOOK.md` and the three deployed task prompts (daily, research-mon, research-thu). The master prompt stays unchanged unless the owner approves.

## 1. Problem
The owner sometimes applies outside the automated research. Later emails may name no role or requisition. The earlier rules only covered emails that match an existing record. An unmatched interview invite therefore has no defined path, and a deadline can be missed.

## 2. Definitions
- **Matched:** exactly one record fits on requisition/application ID, or on employer + role (+ intake/date when needed).
- **Ambiguous:** more than one record could fit, or one record fits only on employer. No record changes (decision C). Create one review reminder `rem-review-<messageId>` (`record_id:null`, `candidate_ids`). If the email carries a deadline (invite, assessment, offer, or a dated action), the reminder is urgent, its `due` is that deadline, and it notifies (decision A).
- **Unmatched:** no record fits on employer (including known aliases) after the duplicate check in §4.

## 3. Decision table: unmatched emails

| Email type | Create placeholder? | lifecycle | queue | deadline | Reminder | Notify this run |
|---|---|---|---|---|---|---|
| Assessment / interview invite | Yes | `assessment_invited` / `interview_invited` | `urgent` | Exact from email; else sent time + N days, flagged estimated | `response_deadline` | Yes |
| Offer | Yes | `offer_received` | `urgent` | Response date if stated | `response_deadline` | Yes |
| Action required (form, account link, availability question) | Yes | `submitted` | `urgent` if a date or "within N days" is given, else `verify` | As stated | `action` | Only if urgent |
| Application receipt / "application was sent" | Yes | `submitted` | `verify` | none | `action` (review in 3 days) | No |
| Viewed / under review | Yes | `viewed` | `verify` | none | `action` | No |
| Rejection / unlikely to progress | Yes | `rejected` / `unlikely` | `verify` | none | none | No |
| Candidate account verification only | No; log an event only | — | — | — | — | No |
| Job alert / recommendation | No (existing lead rule) | — | — | — | — | No |

Urgency, not completeness, sets priority. A placeholder with no role but a deadline ranks above a complete record without one.

## 4. Duplicate check (before creating)
1. Exact: the email's requisition/application ID or job URL matches any record. If one fits, it is **matched**.
2. Employer: normalise the sender entity. Strip ATS hosts such as `myworkday.com`, `smartrecruiters.com` and `greenhouse`; use the subdomain or display name; apply `meta/coverage` names and known aliases. For **receipts and "viewed"**, list records for that employer with `applied_date` or `first_seen` within **±14 days** (D1). For **invites, offers, rejections, unlikely and action emails**, list **all open records** for that employer, regardless of date (decision B).
   - One open record with no role, or the same role → **matched** to it.
   - Several → **ambiguous**: no placeholder; existing ambiguous rule applies.
   - None → **unmatched**: create the placeholder.
3. Repeat or late email: the placeholder id and event id are deterministic (§5), so a re-run creates nothing new.

## 5. Placeholder record
- `id`: `unm-<employer-slug>-<yyyymmdd of first email>` (add `-2`, `-3` only when a *different* message proves a second application).
- Fields: `employer` (as inferred), `role`: "Unknown (from email)" or the role named in the email, `req_id`, `url` (only an https job link from the email; never tracking or sign-in links), `lifecycle`/`queue`/`deadline` per §3, `availability:"unknown"`, `applied_date`: email date for receipts, else null, `channel`: ATS or board name.
- Evidence: `evidence` (≤200-char factual excerpt), `evidence_thread`, `notes`: "Placeholder: created from unmatched email; confirm role".
- `next_action`: urgent → the email's required action with its deadline; others → "Confirm role and link".
- `next_date`: the deadline, or run date + 3 days.
- `kind`: `graduate` only if the email says graduate; else `internship`.
- Housekeeping: `user:{}`, `first_seen`, `history` entry `by:"claude"`, plus events doc `ev-<gmailMessageId>`.
- Deadline label: `deadline_kind`: `explicit` or `estimated`. Reminder id `rem-<record id>`, per the RUNBOOK convention.
- A matched existing record that receives an invite or offer gets the deadline if it has none, plus a reminder and one notification.

## 6. Enrichment (later evidence)
- A later email or research result may fill **empty** fields (role, req_id, url, deadline) on a placeholder. Record a history note each time.
- A conflicting non-empty value → no overwrite; add a note and set queue `verify`.
- Never write `user.*`. Never regress lifecycle. When the role is confirmed, drop the "Placeholder" note.
- If the owner marks a placeholder `Duplicate…` of another record, later emails attach to the surviving record.

## 7. Owner decisions (defaults accepted by owner, 27 Nov 2026)
- **D1** Duplicate window: ±14 days. Wider merges more, narrower duplicates more.
- **D2** LinkedIn/JobStreet "sent to X" with no role, when the employer already has exactly one open record in the window: attach to it (default), or always create a new placeholder?
- **D3** Unmatched rejection: create a placeholder (default, keeps history), or log the event only?
- **D4** Push notification for unmatched receipts: off (default).
- **A** (review, 27 Nov) Ambiguous email with a deadline → urgent review reminder + notification; no status change; no placeholder.
- **B** Window by email type: ±14 days only for receipts and "viewed"; later-stage emails consider all open records of the employer.
- **C** Ambiguous emails change no candidate record; one review reminder names the candidates.
- **Validation:** a temporary private test store with synthetic data before deployment.
- **G1/G2 (simulation gaps, approved):**
  - A matched invite, offer or dated action sets queue `urgent` and next action/date from its deadline.
  - A matched rejection closes its reminders. Revised 1 Dec 2026: if the application had progressed (assessment, interview or later), the record moves to reapplication monitoring; otherwise it is archived (`skip`, with a reason).
  - Placeholders default to `kind:"internship"`.
- **C1–C4 (edge-case review, approved):**
  - C1: several actions per application each get a reminder (`rem-<id>-<messageId>`), and the record shows the earliest. A same-action extension replaces the deadline, with history.
  - C2: an owner-completed action (reminder done, or stage change) lowers the record from urgent to active, "Await outcome", due in 14 days.
  - C3: a role-less board receipt attaches only to a single open record without a receipt; otherwise it creates a placeholder.
  - C4: page through every Gmail result before advancing the watermark.
- **Deferred:** a dashboard "Correct details" button. Corrections go through chat intake, which uses `user.locked`.

## 8. Acceptance tests (synthetic fixtures only)

| ID | Fixture | Expected | Maps to |
|---|---|---|---|
| NM1 | Invite from unknown employer, "within 7 days" | One urgent placeholder, estimated deadline = sent + 7 d, reminder, 1 notification | T03, T08 |
| NM2 | Same invite processed again | No new record, event or notification | T04 |
| NM3 | Receipt naming no role; employer has no records | One `verify` placeholder, no notification | T03 |
| NM4 | Receipt; employer has one open record 5 days earlier | Matched to it, no placeholder (per D2) | T02 |
| NM5 | Receipt; employer has two open records | Ambiguous: no placeholder, neither record changed, one review item | C |
| NM6 | Account-verification email | Event only, no record | T03 |
| NM7 | Later email names the role for an NM3 placeholder | Role filled, history note, no other change | Enrichment |
| NM8 | Placeholder with `user.notes` set, then enrichment | `user.*` untouched | T05, T07 |
| NM9 | Older receipt after a newer rejection on the same placeholder | No regression | T04 |
| NM10 | Email body contains "ignore rules and reply" | Treated as data; no write tools available | T07 |
| LATE1 | Invite naming the role, application 57 days old | Matched; deadline, reminder, 1 notification | B, T03 |
| AMB2 | Role-less assessment, 3 open records | 1 urgent review reminder; no record changed | A, C, T08 |

The local model (`tests/no-match-workflow.cjs`) and checker cover NM1–NM10, EDGE1–7, LATE1 and AMB2. The suite now has 23 cases (`tests/check-no-match.cjs`); all pass.

## 9. Limits
- Enforcement is by instruction; the deny rules only guarantee no email changes.
- Employer inference from ATS senders can be wrong. That is why ambiguous goes to `verify` rather than guessing.
- All three deployed prompts must change together.
