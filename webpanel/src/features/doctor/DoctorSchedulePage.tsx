import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock3, Globe2 } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { PageHeader } from '@/shared/components/ui/PageHeader';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { EmptyState } from '@/shared/components/ui/EmptyState';
import { ListSkeleton } from '@/shared/components/ui/Shimmer';
import { createSlot, deleteSlot, listSlots } from '@/services/dataService';
import type { DoctorSlot } from '@/types/database';
import styles from './DoctorSchedulePage.module.css';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SLOT_STARTS = [
  '09:00',
  '09:30',
  '10:00',
  '10:30',
  '11:00',
  '11:30',
  '12:00',
  '12:30',
  '13:00',
  '13:30',
  '14:00',
  '14:30',
  '15:00',
  '15:30',
  '16:00',
  '16:30',
  '17:00',
];

function toISODate(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseISODate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

function addMinutes(hm: string, minutes: number) {
  const [h, min] = hm.split(':').map(Number);
  const total = (h || 0) * 60 + (min || 0) + minutes;
  const nh = Math.floor(total / 60) % 24;
  const nm = total % 60;
  return `${String(nh).padStart(2, '0')}:${String(nm).padStart(2, '0')}`;
}

function formatVoiceDate(iso: string) {
  return parseISODate(iso).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function formatVoiceTime(hm: string) {
  const [hStr, mStr] = hm.split(':');
  let h = Number(hStr);
  const m = Number(mStr) || 0;
  if (!Number.isFinite(h)) return hm;
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${ampm}`;
}

function monthLabel(year: number, month: number) {
  return new Date(year, month, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
}

function buildMonthCells(year: number, month: number) {
  const first = new Date(year, month, 1);
  const startPad = first.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<{ iso: string; day: number; inMonth: boolean } | null> = [];

  for (let i = 0; i < startPad; i += 1) cells.push(null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    const d = new Date(year, month, day);
    cells.push({ iso: toISODate(d), day, inMonth: true });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function DoctorSchedulePage() {
  const { user } = useAuth();
  const doctorId = user?.doctor_id;
  const todayIso = toISODate(new Date());
  const timezone =
    user?.hospital?.timezone?.trim() ||
    user?.doctor?.hospitals?.timezone?.trim() ||
    Intl.DateTimeFormat().resolvedOptions().timeZone;

  const [rows, setRows] = useState<DoctorSlot[]>([]);
  const [viewYear, setViewYear] = useState(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState(() => new Date().getMonth());
  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [selectedStart, setSelectedStart] = useState('10:00');
  const [busy, setBusy] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const selectedEnd = addMinutes(selectedStart, 30);

  async function reload() {
    if (!doctorId) return;
    setRows(await listSlots(doctorId));
  }

  useEffect(() => {
    void (async () => {
      if (!doctorId) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        await reload();
      } finally {
        setLoading(false);
      }
    })();
  }, [doctorId]);

  const datesWithSlots = useMemo(() => {
    const set = new Set<string>();
    for (const s of rows) {
      if (s.appointment_date) set.add(s.appointment_date);
    }
    return set;
  }, [rows]);

  const daySlots = useMemo(
    () =>
      rows
        .filter((s) => s.appointment_date === selectedDate)
        .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time))),
    [rows, selectedDate],
  );

  const takenStarts = useMemo(() => {
    const set = new Set<string>();
    for (const s of daySlots) set.add(String(s.start_time).slice(0, 5));
    return set;
  }, [daySlots]);

  const monthCells = useMemo(() => buildMonthCells(viewYear, viewMonth), [viewYear, viewMonth]);

  function shiftMonth(delta: number) {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  }

  async function onAddSlot() {
    if (!doctorId || !selectedDate || !selectedStart) return;
    if (selectedDate < todayIso) {
      setError('Choose today or a future date.');
      return;
    }
    if (takenStarts.has(selectedStart)) {
      setError('That time is already on your schedule.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await createSlot({
        doctor_id: doctorId,
        appointment_date: selectedDate,
        start_time: `${selectedStart}:00`,
        end_time: `${selectedEnd}:00`,
      });
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create slot');
    } finally {
      setBusy(false);
    }
  }

  async function onRemove(id: string) {
    setRemovingId(id);
    setError('');
    try {
      await deleteSlot(id);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove slot');
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Your clinic"
        title="Schedule"
        subtitle="Pick a day, choose an open time, and publish slots patients can book."
      />

      <Card className={styles.composer} delay={0.04}>
        <section className={styles.calendarPane} aria-label="Choose date">
          <div className={styles.calendarHead}>
            <h2 className={styles.monthLabel}>{monthLabel(viewYear, viewMonth)}</h2>
            <div className={styles.navGroup}>
              <button
                type="button"
                className={styles.navBtn}
                aria-label="Previous month"
                onClick={() => shiftMonth(-1)}
              >
                <ChevronLeft size={18} aria-hidden />
              </button>
              <button
                type="button"
                className={`${styles.navBtn} ${styles.navBtnPrimary}`}
                aria-label="Next month"
                onClick={() => shiftMonth(1)}
              >
                <ChevronRight size={18} aria-hidden />
              </button>
            </div>
          </div>

          <div className={styles.weekdays} aria-hidden>
            {WEEKDAYS.map((d) => (
              <div key={d} className={styles.weekday}>
                {d}
              </div>
            ))}
          </div>

          <div className={styles.days} role="grid" aria-label={monthLabel(viewYear, viewMonth)}>
            {monthCells.map((cell, idx) => {
              if (!cell) {
                return <div key={`empty-${idx}`} />;
              }
              const isPast = cell.iso < todayIso;
              const isSelected = cell.iso === selectedDate;
              const hasSlots = datesWithSlots.has(cell.iso);
              return (
                <button
                  key={cell.iso}
                  type="button"
                  role="gridcell"
                  aria-label={`${formatVoiceDate(cell.iso)}${hasSlots ? ', has slots' : ''}`}
                  aria-pressed={isSelected}
                  disabled={isPast}
                  className={[
                    styles.day,
                    isPast ? styles.dayDisabled : '',
                    isSelected ? styles.daySelected : '',
                    hasSlots && !isSelected ? styles.dayHasSlots : '',
                    isSelected && hasSlots ? styles.dayHasSlots : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => {
                    setSelectedDate(cell.iso);
                    setError('');
                  }}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className={styles.timezone}>
            <Globe2 size={16} className={styles.timezoneIcon} aria-hidden />
            <span>Time zone</span>
            <span className={styles.timezoneChip}>{timezone}</span>
          </div>
        </section>

        <section className={styles.timesPane} aria-label="Choose start time">
          <div className={styles.timesHead}>
            <h3>Available times</h3>
            <span className={styles.timesHint}>30 min visits</span>
          </div>
          <div className={styles.timesScroll} role="listbox" aria-label="Start times">
            {SLOT_STARTS.map((hm) => {
              const taken = takenStarts.has(hm);
              const selected = selectedStart === hm;
              return (
                <button
                  key={hm}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  disabled={taken}
                  className={[
                    styles.timePill,
                    selected ? styles.timeSelected : '',
                    taken ? styles.timeTaken : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => {
                    setSelectedStart(hm);
                    setError('');
                  }}
                >
                  {formatVoiceTime(hm)}
                </button>
              );
            })}
          </div>
        </section>

        <div className={styles.footer}>
          <div>
            <p className={styles.summary}>
              Publishing <strong>{formatVoiceDate(selectedDate)}</strong> from{' '}
              <strong>{formatVoiceTime(selectedStart)}</strong> to{' '}
              <strong>{formatVoiceTime(selectedEnd)}</strong>
            </p>
            {error ? (
              <p className={styles.error} role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <Button type="button" loading={busy} onClick={() => void onAddSlot()} icon={<Clock3 size={18} aria-hidden />}>
            Add slot
          </Button>
        </div>
      </Card>

      <Card delay={0.1}>
        <div className={styles.panelHead}>
          <h3 id="day-slots-heading">Slots on {formatVoiceDate(selectedDate)}</h3>
          <span className={styles.panelCount}>
            {daySlots.length === 0 ? 'None yet' : `${daySlots.length} published`}
          </span>
        </div>

        {loading ? (
          <ListSkeleton rows={4} />
        ) : daySlots.length === 0 ? (
          <EmptyState
            icon={<Clock3 size={22} aria-hidden />}
            title="No slots this day"
            description="Select a time on the right, then tap Add slot to publish it for patients."
          />
        ) : (
          <ul className={styles.list} aria-labelledby="day-slots-heading">
            {daySlots.map((s) => (
              <li key={s.id} className={styles.row}>
                <div className={styles.rowWhen}>
                  <strong>
                    {formatVoiceTime(String(s.start_time).slice(0, 5))} –{' '}
                    {formatVoiceTime(String(s.end_time).slice(0, 5))}
                  </strong>
                  <span>{formatVoiceDate(s.appointment_date)}</span>
                </div>
                <div className={styles.rowActions}>
                  <Badge>{s.status}</Badge>
                  <Button
                    type="button"
                    variant="danger"
                    loading={removingId === s.id}
                    onClick={() => void onRemove(s.id)}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
