# Business rules and decision tables

## 1. Email classification → record, reminder and notification
| Evidence in email | New status | Queue | Reminder created | Notify owner |
|---|---|---|---|---|
| Assessment or interview invitation | Assessment / interview invited | Urgent | Response deadline, due = employer deadline | Yes |
| Offer | Offer received | Urgent | Response deadline | Yes |
| Action required (form, documents) | Unchanged (submitted) | Urgent if dated, otherwise verify | Action | Only if urgent |
| Application receipt | Submitted | Verify | Action, due in 3 days | No |
| Application viewed | Viewed | Verify | Action, due in 3 days | No |
| Rejection | Rejected | Reapplication watch **if the application had progressed**, otherwise archived (skip) | None; open reminders closed | No |
| Job alert or newsletter | Never status evidence | — | — | — |

## 2. Matching and exceptions
| Situation | Rule |
|---|---|
| Requisition ID or job URL matches one record | Update that record |
| One candidate with the same role | Update that record |
| Role-less board receipt, one open record without a receipt | Attach the receipt; if that record already has one, treat it as a new application |
| Several candidates (for example, no role named and two open applications at that employer) | **No change.** Create a review item for the owner |
| No candidate | Create a placeholder record with the status and deadline from the email |
| Email already processed (same message ID) | Skip |

## 3. Deadlines
| Wording | Due | Label |
|---|---|---|
| "by 5 Dec, 18:00" | 5 Dec 18:00 | Stated |
| "within 7 days of this email" | Send time + 7 days | Estimated |
| A later email changes the date | Replace the due date and keep the previous one in history; move the calendar event | Same as source |

## 4. Calendar sync eligibility
| Reminder type | Synced? |
|---|---|
| Employer response deadline (assessment, interview, offer) | Yes |
| Urgent action with a date | Yes |
| Application closing date | Only if the role is queued to apply now |
| Owner's own target dates, follow-ups, hold reviews, watches | No (dashboard only) |

## 5. Job-alert screening
| Step | Rule |
|---|---|
| Triage | Single-vacancy alerts are decided from subject and snippet. Digest bodies are opened within a budget: 8 per daily run, 15 per research run. Over budget means **deferred** to a later run rather than discarded. |
| Deduplicate | Match on requisition ID, official URL, or employer + role + intake. Different requisition IDs stay distinct. An already-applied role is never recommended. |
| Filter | Senior roles; on-site roles outside the location constraint; role types the owner excluded (roles mainly measured on sales quota, pure QA test execution; consultative presales, solutions engineering and solutions consulting stay in scope); confirmed closed. **Unknown is not a reason to filter.** |
| Verify | Research runs check the official posting. 404 means removed (Monitor); 429 or blocked means **not** closed (retry). |
| Prioritise | Apply first · Consider applying · Verify first · Monitor · Skip. Daily runs record at most 3 new leads; the rest are listed. |

## 6. Notifications
Push at most one notification per run, and only for:
- a new escalation level;
- a status change on evidence;
- a new urgent item;
- a deadline within 3 days;
- a system failure.

Routine leads never notify.
