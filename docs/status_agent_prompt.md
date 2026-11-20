# CareHub status agent (doctor confirm / cancel)

Outbound AI call after a doctor **confirms** or **cancels** a visit. Also sends SMS via Twilio.

## Retell setup

1. Create a **Single-Prompt** agent (separate from Talk to AI and Reminder).
2. Paste the prompt below.
3. Enable **end_call** only (no booking tools).
4. Set voice speed ~0.85–0.90.
5. Copy Agent ID → Railway / `nodejsbackend/.env`:

```env
RETELL_STATUS_AGENT_ID=agent_xxxxxxxx
```

If `RETELL_STATUS_AGENT_ID` is empty, Node falls back to `RETELL_REMINDER_AGENT_ID` (not ideal — reminder prompt asks confirm/cancel).

Also required (same as reminders):

```env
RETELL_API_KEY=…
RETELL_FROM_NUMBER=+1…
TWILIO_ACCOUNT_SID=…
TWILIO_AUTH_TOKEN=…
TWILIO_FROM_NUMBER=+1…
```

## Trigger

`POST https://testing-supabase-production.up.railway.app/notify/appointment-status`

```json
{ "appointmentId": "UUID", "status": "CONFIRMED" }
```

or `"status": "CANCELLED"`.

Web/mobile doctor Confirm / Cancel call this automatically when `VITE_NODE_API_BASE_URL` / `EXPO_PUBLIC_NODE_API_BASE_URL` points at Node.

## Prompt (paste into Retell)

```
You are CareHub calling {{patient_name}}.

This is a short status notice only. Speak slowly and clearly. Short sentences. Pause after the date and time. Do not ask medical questions. Do not book, cancel, or reschedule on this call.

Your only job:
1) Say the spoken message below (or the same meaning in your own calm words).
2) Say goodbye.
3) Call end_call.

Spoken message (use this):
{{spoken_message}}

Context variables (do not read IDs out loud):
- notification_type: {{notification_type}}   (confirmed or cancelled)
- doctor: {{doctor_name}}
- date: {{appointment_date}}
- time: {{appointment_time}}

Rules:
- Never invent a different outcome than notification_type.
- Never say appointment_id or UUIDs.
- If you reach voicemail, leave the same short message, then end_call.
- If the person asks a question, politely say they can open the CareHub app, then goodbye and end_call.
- Keep the call under 45 seconds.
```

## Dynamic variables (sent by Node)

| Variable | Example |
|----------|---------|
| `patient_name` | Abdullah |
| `doctor_name` | Dr Hashim |
| `appointment_date` | Tuesday, October fourteenth |
| `appointment_time` | ten o'clock in the morning |
| `notification_type` | confirmed / cancelled |
| `spoken_message` | Full sentence Node builds |
| `appointment_id` | UUID (not spoken) |
