import Retell from 'retell-sdk';
import { config } from '../config.js';
import { displayName } from '../utils/displayName.js';
import { formatErrorMessage } from '../utils/errors.js';
import { normalizePhoneE164, sendSms, type SmsSendResult } from './sms.js';
import { getSupabase } from './supabase.js';

export type StatusKind = 'CONFIRMED' | 'CANCELLED';

export type StatusNotifyResult = {
  appointmentId: string;
  kind: StatusKind;
  sms: SmsSendResult;
  call:
    | { status: 'sent'; to: string; callId?: string }
    | { status: 'skipped'; reason: string }
    | { status: 'error'; reason: string };
};

type UserContactRow = {
  phone?: string | null;
  full_name?: string | null;
  name?: string | null;
};

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `***${digits.slice(-4)}`;
}

function logStatus(level: 'info' | 'warn' | 'error', title: string, extra?: Record<string, unknown>) {
  const line = extra ? `${title} ${JSON.stringify(extra)}` : title;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

function formatVoiceDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function formatVoiceTime(time: string): string {
  const [hStr, minStr] = String(time).split(':');
  let h = Number(hStr);
  const min = Number(minStr) || 0;
  if (!Number.isFinite(h)) return String(time).slice(0, 5);
  const period = h < 12 ? 'in the morning' : h < 17 ? 'in the afternoon' : 'in the evening';
  h = h % 12 || 12;
  if (min === 0) return `${h} o'clock ${period}`;
  return `${h} ${String(min).padStart(2, '0')} ${period}`;
}

function formatSmsDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatSmsTime(time: string): string {
  return String(time ?? '').slice(0, 5) || time;
}

function statusAgentId(): string {
  return config.retellStatusAgentId || config.retellReminderAgentId;
}

export function isStatusCallConfigured(): boolean {
  return Boolean(config.retellApiKey && statusAgentId() && config.retellFromNumber);
}

async function loadPublicUserRow(userId: string): Promise<UserContactRow | null> {
  const supabase = getSupabase();
  const attempts = ['phone, full_name', 'phone, name', '*'] as const;
  let lastError = '';
  for (const columns of attempts) {
    const { data, error } = await supabase.from('users').select(columns).eq('id', userId).maybeSingle();
    if (!error) return (data as UserContactRow | null) ?? null;
    lastError = formatErrorMessage(error);
    if (!/does not exist/i.test(lastError)) break;
  }
  logStatus('warn', '[status] users lookup failed', { userId, reason: lastError });
  return null;
}

async function loadUserContact(userId: string): Promise<{ phone: string | null; name: string }> {
  const user = await loadPublicUserRow(userId);
  let phone = user?.phone ?? null;
  let name = displayName(user, '');

  if (!phone || !name) {
    const { data: authData, error: authError } = await getSupabase().auth.admin.getUserById(userId);
    if (authError) {
      logStatus('warn', '[status] auth user lookup failed', {
        userId,
        reason: formatErrorMessage(authError),
      });
    } else {
      const meta = authData.user?.user_metadata ?? {};
      phone =
        phone ||
        authData.user?.phone ||
        (typeof meta.phone === 'string' ? meta.phone : null);
      name =
        name ||
        (typeof meta.full_name === 'string' ? meta.full_name : '') ||
        (typeof meta.name === 'string' ? meta.name : '');
    }
  }

  return { phone, name: name || 'there' };
}

function buildSmsBody(params: {
  kind: StatusKind;
  doctorName: string;
  date: string;
  time: string;
}): string {
  if (params.kind === 'CONFIRMED') {
    return [
      'CareHub: Your appointment is confirmed.',
      `Doctor: ${params.doctorName}`,
      `Date: ${formatSmsDate(params.date)}`,
      `Time: ${formatSmsTime(params.time)}`,
      'Open the app → My Visits for details.',
    ].join('\n');
  }
  return [
    'CareHub: Your appointment was cancelled.',
    `Doctor: ${params.doctorName}`,
    `Date: ${formatSmsDate(params.date)}`,
    `Time: ${formatSmsTime(params.time)}`,
    'Open the app to book a new time if needed.',
  ].join('\n');
}

function buildSpokenMessage(params: {
  kind: StatusKind;
  patientName: string;
  doctorName: string;
  dateLabel: string;
  timeLabel: string;
}): string {
  if (params.kind === 'CONFIRMED') {
    return (
      `Hello ${params.patientName}. This is CareHub calling. ` +
      `Doctor ${params.doctorName} has confirmed your appointment on ${params.dateLabel} at ${params.timeLabel}. ` +
      `We look forward to seeing you. Goodbye.`
    );
  }
  return (
    `Hello ${params.patientName}. This is CareHub calling. ` +
    `Doctor ${params.doctorName} has cancelled your appointment on ${params.dateLabel} at ${params.timeLabel}. ` +
    `You can book a new time in the CareHub app. Goodbye.`
  );
}

/**
 * After a doctor confirms or cancels a visit: SMS + outbound AI call.
 * Never throws — doctor UI must not fail if Twilio/Retell is down.
 */
export async function notifyAppointmentStatus(
  appointmentId: string,
  kind: StatusKind,
): Promise<StatusNotifyResult> {
  const id = appointmentId?.trim();
  console.log('');
  console.log(`[status] ---------- STATUS NOTIFY START ${id || '(no id)'} ${kind} ----------`);

  const emptySms: SmsSendResult = { status: 'skipped', reason: 'Missing appointmentId' };
  if (!id) {
    return {
      appointmentId: '',
      kind,
      sms: emptySms,
      call: { status: 'skipped', reason: 'Missing appointmentId' },
    };
  }

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('appointments')
      .select('id, patient_id, doctor_id, appointment_date, appointment_time, status')
      .eq('id', id)
      .maybeSingle();

    if (error) {
      const reason = formatErrorMessage(error);
      logStatus('error', '[status] load appointment failed', { appointmentId: id, reason });
      return {
        appointmentId: id,
        kind,
        sms: { status: 'error', reason },
        call: { status: 'error', reason },
      };
    }
    if (!data) {
      return {
        appointmentId: id,
        kind,
        sms: { status: 'skipped', reason: 'Appointment not found' },
        call: { status: 'skipped', reason: 'Appointment not found' },
      };
    }

    let phone: string | null = null;
    let patientName = 'there';
    if (data.patient_id) {
      const { data: patient } = await supabase
        .from('patients')
        .select('user_id')
        .eq('id', data.patient_id)
        .maybeSingle();
      if (patient?.user_id) {
        const contact = await loadUserContact(patient.user_id);
        phone = contact.phone;
        patientName = contact.name;
      }
    }

    let doctorName = 'Doctor';
    if (data.doctor_id) {
      const { data: doctor } = await supabase
        .from('doctors')
        .select('user_id')
        .eq('id', data.doctor_id)
        .maybeSingle();
      if (doctor?.user_id) {
        const contact = await loadUserContact(doctor.user_id);
        doctorName = contact.name === 'there' ? 'Doctor' : contact.name;
      }
    }

    const dateRaw = String(data.appointment_date ?? '');
    const timeRaw = String(data.appointment_time ?? '');
    const dateLabel = formatVoiceDate(dateRaw);
    const timeLabel = formatVoiceTime(timeRaw);
    const spokenMessage = buildSpokenMessage({
      kind,
      patientName,
      doctorName,
      dateLabel,
      timeLabel,
    });

    const smsBody = buildSmsBody({
      kind,
      doctorName,
      date: dateRaw,
      time: timeRaw,
    });

    logStatus('info', '[status] Loaded appointment', {
      appointmentId: id,
      kind,
      doctor: doctorName,
      patient: patientName,
      patientPhone: phone ? maskPhone(phone) : null,
      e164: Boolean(normalizePhoneE164(phone)),
    });

    const sms = await sendSms(phone ?? '', smsBody);

    let call: StatusNotifyResult['call'];
    const e164 = normalizePhoneE164(phone);
    if (!isStatusCallConfigured()) {
      call = {
        status: 'skipped',
        reason:
          'Status call not configured (need RETELL_API_KEY, RETELL_STATUS_AGENT_ID or RETELL_REMINDER_AGENT_ID, RETELL_FROM_NUMBER)',
      };
    } else if (!e164) {
      call = { status: 'skipped', reason: 'Phone missing or not E.164 (+…)' };
    } else {
      try {
        const agentId = statusAgentId();
        const retell = new Retell({ apiKey: config.retellApiKey });
        logStatus('info', '[status] Retell createPhoneCall…', {
          appointmentId: id,
          kind,
          to: maskPhone(e164),
          from: maskPhone(config.retellFromNumber),
          agent: agentId.slice(0, 12) + '…',
        });
        const created = await retell.call.createPhoneCall({
          from_number: config.retellFromNumber,
          to_number: e164,
          override_agent_id: agentId,
          metadata: {
            patient_id: data.patient_id,
            appointment_id: data.id,
            doctor_id: data.doctor_id ?? '',
            notification_type: kind.toLowerCase(),
          },
          retell_llm_dynamic_variables: {
            patient_name: patientName,
            doctor_name: doctorName,
            appointment_date: dateLabel,
            appointment_time: timeLabel,
            appointment_id: data.id,
            notification_type: kind.toLowerCase(),
            spoken_message: spokenMessage,
          },
        });
        call = { status: 'sent', to: e164, callId: created.call_id };
        logStatus('info', '[status] call queued', {
          appointmentId: id,
          callId: created.call_id,
          to: maskPhone(e164),
        });
      } catch (err) {
        const reason = formatErrorMessage(err);
        call = { status: 'error', reason };
        logStatus('error', '[status] call failed', { appointmentId: id, reason });
      }
    }

    console.log(`[status] ---------- STATUS NOTIFY END ${id} ----------`);
    console.log('');
    return { appointmentId: id, kind, sms, call };
  } catch (err) {
    const reason = formatErrorMessage(err);
    logStatus('error', '[status] unexpected failure', { appointmentId: id, reason });
    console.log(`[status] ---------- STATUS NOTIFY END ${id} ----------`);
    console.log('');
    return {
      appointmentId: id,
      kind,
      sms: { status: 'error', reason },
      call: { status: 'error', reason },
    };
  }
}
