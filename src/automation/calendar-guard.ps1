# CareerCore calendar guard (PreToolUse hook).
# Blocks any Google Calendar connector call that is not aimed at an allowlisted
# calendar, and any write that would invite people or make an event public.
# Fails closed: if the input cannot be read, the call is blocked.
# Exit 0 = allow, exit 2 = block (stderr is shown to Claude as the reason).

$ErrorActionPreference = 'Stop'
function Block-Call([string]$why) { [Console]::Error.WriteLine("Calendar guard blocked this call: $why"); exit 2 }

try {
    $raw = [Console]::In.ReadToEnd()
    $evt = $raw | ConvertFrom-Json
} catch { Block-Call 'hook input could not be parsed' }

$tool = [string]$evt.tool_name
$inp  = $evt.tool_input
$allowFile = Join-Path $PSScriptRoot 'calendar-allowlist.txt'
if (-not (Test-Path $allowFile)) { Block-Call 'allowlist file missing' }
$allowed = @(Get-Content $allowFile | ForEach-Object { $_.Trim() } | Where-Object { $_ -and -not $_.StartsWith('#') })

# Tools that only act on the primary calendar or are never needed.
if ($tool -match '__(search_events|suggest_time|delete_event|respond_to_event)$') { Block-Call "$tool is not permitted" }

# list_calendars reads names only; allow it.
if ($tool -match '__list_calendars$') { exit 0 }

$cal = [string]$inp.calendarId
if (-not $cal) { Block-Call 'calendarId missing (would default to the primary calendar)' }
if ($allowed -notcontains $cal) { Block-Call 'calendarId is not an allowlisted Recruitment calendar' }

if ($tool -match '__(create_event|update_event)$') {
    foreach ($f in 'attendees','attendeeEmails','addedAttendees','addedAttendeeEmails','attachments','addedAttachments') {
        if ($inp.PSObject.Properties[$f] -and @($inp.$f).Count -gt 0) { Block-Call "$f is not permitted" }
    }
    if ($inp.addGoogleMeetUrl -eq $true -or $inp.googleMeetUrl) { Block-Call 'Meet links are not permitted' }
    if ([string]$inp.visibility -eq 'public') { Block-Call 'public visibility is not permitted' }
    if ($inp.eventType -and [string]$inp.eventType -notin @('DEFAULT','EVENT_TYPE_UNSPECIFIED')) { Block-Call 'only default events are permitted' }
}
exit 0
