export const BUSINESS_TIME_ZONE = "Asia/Shanghai";
export const BUSINESS_TIME_ZONE_OFFSET_HOURS = 8;

const BUSINESS_TIME_ZONE_OFFSET_MS = BUSINESS_TIME_ZONE_OFFSET_HOURS * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

type DateInput = Date | string | number;

export type BusinessDateFormat =
  | "date-key"
  | "month-key"
  | "date-slash"
  | "month-label"
  | "full-date-label"
  | "month-day"
  | "month-day-slash"
  | "time"
  | "time-seconds"
  | "file-timestamp";

function toDate(value: DateInput) {
  return value instanceof Date ? value : new Date(value);
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

export function businessDateParts(value: DateInput) {
  const shifted = new Date(toDate(value).getTime() + BUSINESS_TIME_ZONE_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

export function formatBusinessDate(value: DateInput, pattern: BusinessDateFormat) {
  const { year, month, day, hour, minute, second } = businessDateParts(value);
  const monthText = pad(month);
  const dayText = pad(day);
  const hourText = pad(hour);
  const minuteText = pad(minute);
  const secondText = pad(second);

  switch (pattern) {
    case "date-key": return `${year}-${monthText}-${dayText}`;
    case "month-key": return `${year}-${monthText}`;
    case "date-slash": return `${year}/${monthText}/${dayText}`;
    case "month-label": return `${year}年${monthText}月`;
    case "full-date-label": return `${year}年${monthText}月${dayText}日`;
    case "month-day": return `${monthText}月${dayText}日`;
    case "month-day-slash": return `${monthText}/${dayText}`;
    case "time": return `${hourText}:${minuteText}`;
    case "time-seconds": return `${hourText}:${minuteText}:${secondText}`;
    case "file-timestamp": return `${year}-${monthText}-${dayText}-${hourText}${minuteText}`;
  }
}

export function startOfBusinessDay(value: DateInput) {
  const { year, month, day } = businessDateParts(value);
  return new Date(Date.UTC(year, month - 1, day) - BUSINESS_TIME_ZONE_OFFSET_MS);
}

export function endOfBusinessDay(value: DateInput) {
  return new Date(startOfBusinessDay(value).getTime() + DAY_MS - 1);
}

export function addBusinessDays(value: DateInput, amount: number) {
  return new Date(startOfBusinessDay(value).getTime() + Math.trunc(amount) * DAY_MS);
}

export function startOfBusinessYear(value: DateInput) {
  const { year } = businessDateParts(value);
  return businessMonthStart(year, 0);
}

export function startOfBusinessMonth(value: DateInput) {
  const { year, month } = businessDateParts(value);
  return businessMonthStart(year, month - 1);
}

export function businessMonthStart(year: number, monthIndex: number) {
  return new Date(Date.UTC(year, monthIndex, 1) - BUSINESS_TIME_ZONE_OFFSET_MS);
}

export function addBusinessMonths(value: DateInput, amount: number) {
  const { year, month } = businessDateParts(value);
  return businessMonthStart(year, month - 1 + Math.trunc(amount));
}

export function parseBusinessDateKey(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return new Date(Number.NaN);
  const result = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - BUSINESS_TIME_ZONE_OFFSET_MS);
  return formatBusinessDate(result, "date-key") === value ? result : new Date(Number.NaN);
}

export function isSameBusinessDay(left: DateInput, right: DateInput) {
  return formatBusinessDate(left, "date-key") === formatBusinessDate(right, "date-key");
}

export function differenceInBusinessCalendarDays(later: DateInput, earlier: DateInput) {
  return Math.round((startOfBusinessDay(later).getTime() - startOfBusinessDay(earlier).getTime()) / DAY_MS);
}
