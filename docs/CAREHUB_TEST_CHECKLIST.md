# CareHub — Full Test Checklist

**Interactive browser version (recommended):** open [`carehub-test-checklist.html`](./carehub-test-checklist.html) in Chrome/Safari — ticks, accounts, and fail log save in the browser and survive refresh.

Use this markdown copy after migrations **024–031** are applied and Node is on Railway (or local).
Check each box as you go. Order matters: Admin → Hospital → Doctor → Patient → Notify/Voice.

**Environment**
- Web: `VITE_NODE_API_BASE_URL`
- Mobile: `EXPO_PUBLIC_NODE_API_BASE_URL`
- Railway health: `GET /health`

**Accounts (fill in)**

| Role | Email |
|------|-------|
| Platform ADMIN | |
| HOSPITAL_ADMIN | |
| DOCTOR (approved) | |
| PATIENT (same hospital) | |

---

## Phase 0 — Smoke

- [ ] `curl …/health` → `status: ok`
- [ ] `retellConfigured: true`
- [ ] `twilioConfigured: true`
- [ ] `reminderConfigured: true`
- [ ] `statusCallConfigured: true` (needs `RETELL_STATUS_AGENT_ID` or reminder fallback)
- [ ] Web login page loads
- [ ] Mobile login loads
- [ ] Wrong password → clear error
- [ ] Correct login → correct role home

---

## Phase 1 — Hospital onboarding

- [ ] **Apply as hospital** (web) → pending screen
- [ ] Platform admin → hospital requests → **Approve**
- [ ] Hospital admin can sign in
- [ ] Rejected hospital → rejected screen (optional)

---

## Phase 2 — Clinic setup (hospital admin)

- [ ] Departments list / add department
- [ ] Clinic options: specialization
- [ ] Clinic options: qualification
- [ ] Doctor registers → picks hospital → status **PENDING**
- [ ] Hospital admin **Approves** doctor
- [ ] Doctor login → Doctor Home (not pending screen)
- [ ] Pending doctor still blocked from Schedule/Visits

---

## Phase 3 — Doctor schedule (web)

- [ ] Doctor → **Schedule**
- [ ] Month calendar + prev/next
- [ ] Past dates disabled
- [ ] Time pills (30 min) on the right
- [ ] Time zone chip shown
- [ ] Select day + time → **Add slot**
- [ ] Slot appears under “Slots on [date]” as AVAILABLE
- [ ] Dot marker on days that have slots
- [ ] Taken times struck through / disabled
- [ ] **Remove** slot works
- [ ] Mobile schedule (if used) can add/list slots

---

## Phase 4 — Patient booking

- [ ] Patient chooses hospital (if required)
- [ ] Patient Home: greeting, hospital, Find care / My visits
- [ ] Stats: Upcoming / All visits
- [ ] Empty Next visits → CTA works
- [ ] Find care → only **approved** doctors at **their** hospital
- [ ] Book open slot → appointment **PENDING**
- [ ] Booking **SMS** received (E.164 phone)
- [ ] Cannot book doctor at another hospital
- [ ] Taken slot not bookable / error
- [ ] My visits lists the new appointment

---

## Phase 5 — Doctor confirm / cancel + notify

### Confirm

- [ ] Doctor → Visits → **Confirm** on PENDING
- [ ] Status → **CONFIRMED** in doctor UI
- [ ] Patient My visits → **CONFIRMED**
- [ ] Patient **SMS**: appointment confirmed
- [ ] Patient **AI call**: confirm message, then hangup
- [ ] Railway/Node logs: `/notify/appointment-status` SMS + call

### Cancel

- [ ] Doctor → **Cancel** on another visit
- [ ] Status → **CANCELLED**
- [ ] Patient sees CANCELLED
- [ ] Patient **SMS**: cancelled
- [ ] Patient **AI call**: cancel message, then hangup
- [ ] Slot freed (AVAILABLE again) if cancel trigger works

### Mobile doctor (optional)

- [ ] Confirm from appointment detail
- [ ] Cancel visit button works + notify fires

### Force notify (optional)

```bash
curl -X POST https://testing-supabase-production.up.railway.app/notify/appointment-status \
  -H 'Content-Type: application/json' \
  -d '{"appointmentId":"UUID","status":"CONFIRMED"}'
```

- [ ] Returns `sent: true` (or clear skip reason)

---

## Phase 6 — Talk to AI (patient)

- [ ] Talk to AI starts LiveKit/Retell session
- [ ] Mic permission OK
- [ ] Agent lists doctors / slots
- [ ] Book by voice succeeds
- [ ] Node logs: `POST /retell/tools/...`
- [ ] Wrong agent → no random screening questions
- [ ] Other-doctor ask → handled (or redirect); same hospital only

---

## Phase 7 — Reminder outbound call

```bash
curl -X POST https://testing-supabase-production.up.railway.app/notify/reminder-call \
  -H 'Content-Type: application/json' \
  -d '{"appointmentId":"UUID","force":true}'
```

- [ ] Call connects to patient phone
- [ ] Speaks date/time clearly (not `2026-10-14` / `14:30`)
- [ ] **Confirm attending** → thank + end_call (no silent hangup)
- [ ] **Reschedule** → list_slots → `reschedule_appointment` (same appointment id)
- [ ] After reschedule: spoken new time + end_call
- [ ] DB: same `appointment_id`, new date/time; old slot freed
- [ ] **Cancel** → cancel tool → spoken success/fail → end_call
- [ ] Ask other doctor → redirect to app / Talk to AI (no list_doctors)
- [ ] Voicemail → short message + end_call
- [ ] Call >1 min still announces result before end_call

---

## Phase 8 — Admin / edge

- [ ] Platform admin dashboard counts
- [ ] Hospital admin scoped to own hospital only
- [ ] Admin appointments list (scoped if hospital admin)
- [ ] Patient profile edit + account chip
- [ ] Sign out → login
- [ ] Remember me (email only)
- [ ] Empty states helpful (not blank)
- [ ] Slow network → skeleton/loading then content

---

## Phase 9 — Full round-trip (sign-off)

- [ ] Approve hospital
- [ ] Approve doctor
- [ ] Doctor adds tomorrow slots
- [ ] Patient books
- [ ] Booking SMS received
- [ ] Doctor confirms → SMS + AI call
- [ ] Patient sees CONFIRMED
- [ ] Reminder force call works (confirm or reschedule)
- [ ] Doctor cancels another visit → SMS + AI call
- [ ] Patient sees CANCELLED

---

## Fail log (optional)

| # | Phase | What failed | Expected | Actual | Fix |
|---|-------|-------------|----------|--------|-----|
| 1 | | | | | |

---

## Notes

- Patient `users.phone` must be E.164 (`+1…` / `+92…`).
- Status AI agent prompt: [status_agent_prompt.md](./status_agent_prompt.md).
- Reminder agent: same-doctor reschedule only; use `reschedule_appointment`, not cancel+book.
- Do not point Retell functions at `/notify/reminder-call` — that starts dials from Node only.
- Older mobile-focused checklist: [TESTING.md](./TESTING.md).
- Run / env setup: [RUN_GUIDE.md](./RUN_GUIDE.md).
