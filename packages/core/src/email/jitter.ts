/**
 * Humanized Send Window & Jitter Scheduler
 * Ensures emails are never blasted in robotic fixed intervals.
 */

export interface SendScheduleConfig {
  minDelayMinutes: number;
  maxDelayMinutes: number;
  sendWindowStart: string; // "HH:MM"
  sendWindowEnd: string;   // "HH:MM"
  timezone: string;        // e.g. "America/Sao_Paulo"
  sendDays: number[];      // ISO weekday: 1=Mon .. 7=Sun
}

function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Math.max(0, Math.min(23, Number(hStr) || 0));
  const m = Math.max(0, Math.min(59, Number(mStr) || 0));
  return h * 60 + m;
}

function getLocalClockParts(date: Date, timezone: string): { weekday: number; minutesOfDay: number } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const weekdayStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '9') % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');

  const dayMap: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };

  return {
    weekday: dayMap[weekdayStr] ?? 1,
    minutesOfDay: hour * 60 + minute,
  };
}

export function isInsideSendWindow(now: Date, config: SendScheduleConfig): boolean {
  const { weekday, minutesOfDay } = getLocalClockParts(now, config.timezone);
  const allowedDays = config.sendDays.length > 0 ? config.sendDays : [1, 2, 3, 4, 5];
  if (!allowedDays.includes(weekday)) return false;

  const startMin = parseTimeToMinutes(config.sendWindowStart);
  const endMin = parseTimeToMinutes(config.sendWindowEnd);
  return minutesOfDay >= startMin && minutesOfDay <= endMin;
}

export function computeJitterMs(
  minDelayMinutes: number,
  maxDelayMinutes: number,
  randomFn: () => number = Math.random,
): number {
  const min = Math.max(1, minDelayMinutes);
  const max = Math.max(min, maxDelayMinutes);
  const minutes = min + randomFn() * (max - min);
  // Add sub-minute random seconds so timestamps never cluster at :00
  const extraSeconds = Math.floor(randomFn() * 55);
  return Math.round(minutes * 60_000 + extraSeconds * 1_000);
}

export function computeNextFollowUpDate(
  baseDate: Date,
  delayDays: number,
  config: SendScheduleConfig,
  randomFn: () => number = Math.random,
): Date {
  const target = new Date(
    baseDate.getTime() +
      delayDays * 24 * 60 * 60 * 1000 +
      computeJitterMs(config.minDelayMinutes, config.maxDelayMinutes, randomFn),
  );

  // Advance in 5-minute steps until inside the window, so a short one is never skipped (14 days at most)
  let candidate = target;
  for (let i = 0; i < 14 * 288; i += 1) {
    if (isInsideSendWindow(candidate, config)) {
      return candidate;
    }
    candidate = new Date(candidate.getTime() + 5 * 60_000);
  }
  return target;
}
