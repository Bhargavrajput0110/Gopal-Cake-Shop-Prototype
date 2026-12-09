/**
 * Central time/date formatting utilities.
 * Uses 12-hour format (AM/PM) throughout the entire app — easier for
 * non-technical staff, vendors, and customers than 24-hour.
 */

/** Format a date/string as "3:45 PM" */
export function formatTime(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
}

/** Format a date/string as "19 Sep" */
export function formatDate(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
}

/** Format a date/string as "Fri, 19 Sep" */
export function formatDateFull(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
}

/** Format a date/string as "19 Sep · 3:45 PM" */
export function formatDateTime(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (isNaN(d.getTime())) return '—';
  return `${formatDate(d)} · ${formatTime(d)}`;
}

/** Returns 'YYYY-MM-DD' in Asia/Kolkata (IST) timezone */
export function getISTDateKey(date: Date | string = new Date()): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/** Shifts an IST 'YYYY-MM-DD' key by offsetDays (e.g., -1 for yesterday, +1 for tomorrow) */
export function shiftISTDateKey(dateKey: string, offsetDays: number): string {
  const base = new Date(`${dateKey}T12:00:00+05:30`);
  if (isNaN(base.getTime())) return dateKey;
  base.setUTCDate(base.getUTCDate() + offsetDays);
  return getISTDateKey(base);
}

/** Returns exact IST start/end Date bounds for a given YYYY-MM-DD key (defaults to IST today) */
export function getISTDayBounds(dateKey?: string): { start: Date; end: Date; dateKey: string } {
  const key = dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : getISTDateKey(new Date());
  return {
    dateKey: key,
    start: new Date(`${key}T00:00:00+05:30`),
    end: new Date(`${key}T23:59:59.999+05:30`),
  };
}

/** Returns "Yesterday", "Today", "Tomorrow", or a date string (IST-accurate) */
export function formatDayLabel(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (isNaN(d.getTime())) return '—';

  const todayKey = getISTDateKey(new Date());
  const targetKey = getISTDateKey(d);
  if (!targetKey) return '—';

  if (targetKey === todayKey) return 'Today';
  if (targetKey === shiftISTDateKey(todayKey, -1)) return 'Yesterday';
  if (targetKey === shiftISTDateKey(todayKey, 1)) return 'Tomorrow';
  return formatDate(d);
}

/**
 * Checks whether a date falls in the IST window for a given day filter.
 * @param date - the date to check
 * @param filter - 'YESTERDAY' | 'TODAY' | 'TOMORROW' | 'ALL'
 * @param includeOverdue - if true and filter is 'TODAY', also include past dates
 */
export function matchesDayFilter(
  date: Date | string | null | undefined,
  filter: 'YESTERDAY' | 'TODAY' | 'TOMORROW' | 'ALL',
  includeOverdue: boolean = false
): boolean {
  if (filter === 'ALL') return true;
  if (!date) return false;
  const d = typeof date === 'string' ? new Date(date) : date;
  if (isNaN(d.getTime())) return false;

  const todayKey = getISTDateKey(new Date());
  const targetKey = getISTDateKey(d);
  if (!targetKey) return false;

  const offset = filter === 'YESTERDAY' ? -1 : filter === 'TOMORROW' ? 1 : 0;
  const expectedKey = offset === 0 ? todayKey : shiftISTDateKey(todayKey, offset);

  if (includeOverdue && filter === 'TODAY') {
    return targetKey <= todayKey;
  }

  return targetKey === expectedKey;
}
