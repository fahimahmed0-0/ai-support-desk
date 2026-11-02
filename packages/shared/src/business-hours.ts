export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export interface DayHours {
  /** "HH:MM", 24-hour clock, in the business's time zone. */
  open: string;
  close: string;
}

export interface BusinessHours {
  /** IANA time zone, such as "Asia/Kolkata" or "Europe/London". */
  timezone: string;
  /** A missing day means closed that day. */
  days: Partial<Record<Weekday, DayHours>>;
}

const WEEKDAY_BY_SHORT: Record<string, Weekday> = {
  Mon: "mon",
  Tue: "tue",
  Wed: "wed",
  Thu: "thu",
  Fri: "fri",
  Sat: "sat",
  Sun: "sun",
};

function localDayAndMinutes(timezone: string, now: Date): { day: Weekday; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    day: WEEKDAY_BY_SHORT[get("weekday")] ?? "mon",
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** True when the business is open at `now`. No hours set means always open. */
export function isOpenNow(hours: BusinessHours | null | undefined, now = new Date()): boolean {
  if (!hours) return true;
  const { day, minutes } = localDayAndMinutes(hours.timezone, now);
  const today = hours.days[day];
  if (!today) return false;
  const open = toMinutes(today.open);
  const close = toMinutes(today.close);
  // A closing time before the opening time runs past midnight.
  return close > open ? minutes >= open && minutes < close : minutes >= open || minutes < close;
}

const DAY_NAMES: Record<Weekday, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

/**
 * "Mon–Fri 09:00–17:00, Sat 10:00–14:00 (Asia/Kolkata)", for the widget, prompts and
 * emails. Days in a row with the same hours are joined, so it stays short.
 */
export function describeHours(hours: BusinessHours | null | undefined): string | undefined {
  if (!hours) return undefined;
  const runs: Array<{ from: Weekday; to: Weekday; time: string }> = [];
  let previous: Weekday | undefined;
  for (const day of WEEKDAYS) {
    const h = hours.days[day];
    if (!h) {
      previous = undefined;
      continue;
    }
    const time = `${h.open}–${h.close}`;
    const last = runs.at(-1);
    if (last && previous && last.to === previous && last.time === time) last.to = day;
    else runs.push({ from: day, to: day, time });
    previous = day;
  }
  if (!runs.length) return "closed every day";
  const text = runs.map(({ from, to, time }) =>
    from === to ? `${DAY_NAMES[from]} ${time}` : `${DAY_NAMES[from]}–${DAY_NAMES[to]} ${time}`,
  );
  return `${text.join(", ")} (${hours.timezone})`;
}
