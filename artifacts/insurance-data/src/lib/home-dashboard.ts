export type DashboardPeriod =
  | "Today"
  | "Yesterday"
  | "This Week"
  | "Last Week"
  | "This Month"
  | "Last Month"
  | "This Quarter"
  | "Last Quarter"
  | "This Year"
  | "Last Year"
  | "Custom";

export type DashboardDateRange = {
  start: string;
  end: string;
};

const NEW_YORK_TIME_ZONE = "America/New_York";

type DateParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const newYorkPartsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: NEW_YORK_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export const dashboardDateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: NEW_YORK_TIME_ZONE,
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export const dashboardDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: NEW_YORK_TIME_ZONE,
  month: "short",
  day: "numeric",
});

function getNewYorkParts(date: Date): DateParts | null {
  if (Number.isNaN(date.getTime())) return null;

  const values = new Map(
    newYorkPartsFormatter
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );

  const parts = {
    year: values.get("year"),
    month: values.get("month"),
    day: values.get("day"),
    hour: values.get("hour"),
    minute: values.get("minute"),
    second: values.get("second"),
  };

  if (Object.values(parts).some((value) => value === undefined)) return null;
  return parts as DateParts;
}

function newYorkLocalTimeToInstant(parts: DateParts): number {
  const desiredAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  let candidate = desiredAsUtc;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const candidateParts = getNewYorkParts(new Date(candidate));
    if (!candidateParts) return Number.NaN;
    const candidateAsUtc = Date.UTC(
      candidateParts.year,
      candidateParts.month - 1,
      candidateParts.day,
      candidateParts.hour,
      candidateParts.minute,
      candidateParts.second,
    );
    const adjustment = desiredAsUtc - candidateAsUtc;
    candidate += adjustment;
    if (adjustment === 0) break;
  }

  return candidate;
}

function startOfNewYorkCalendarDate(calendar: Date): number {
  return newYorkLocalTimeToInstant({
    year: calendar.getUTCFullYear(),
    month: calendar.getUTCMonth() + 1,
    day: calendar.getUTCDate(),
    hour: 0,
    minute: 0,
    second: 0,
  });
}

function parseDateInput(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const calendar = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  if (
    calendar.getUTCFullYear() !== Number(match[1]) ||
    calendar.getUTCMonth() !== Number(match[2]) - 1 ||
    calendar.getUTCDate() !== Number(match[3])
  ) {
    return null;
  }
  return calendar;
}

export function getNewYorkDateInputValue(date = new Date()): string {
  const parts = getNewYorkParts(date);
  if (!parts) return "";
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function getDashboardPeriodBounds(
  period: DashboardPeriod,
  now = new Date(),
  customRange?: DashboardDateRange,
): { startKey: number; endKey: number } {
  const nowParts = getNewYorkParts(now);
  if (!nowParts) {
    return { startKey: Number.POSITIVE_INFINITY, endKey: Number.NEGATIVE_INFINITY };
  }

  if (period === "Custom") {
    const customStart = parseDateInput(customRange?.start ?? "");
    const customEnd = parseDateInput(customRange?.end ?? "");
    if (!customStart || !customEnd || customStart > customEnd) {
      return { startKey: Number.POSITIVE_INFINITY, endKey: Number.NEGATIVE_INFINITY };
    }
    const endExclusive = new Date(customEnd);
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
    return {
      startKey: startOfNewYorkCalendarDate(customStart),
      endKey: Math.min(startOfNewYorkCalendarDate(endExclusive) - 1, now.getTime()),
    };
  }

  const startCalendar = new Date(
    Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day),
  );
  let endKey = now.getTime();

  if (period === "Yesterday") {
    endKey = startOfNewYorkCalendarDate(startCalendar) - 1;
    startCalendar.setUTCDate(startCalendar.getUTCDate() - 1);
  } else if (period === "This Week" || period === "Last Week") {
    const weekday = startCalendar.getUTCDay();
    const daysSinceMonday = weekday === 0 ? 6 : weekday - 1;
    startCalendar.setUTCDate(startCalendar.getUTCDate() - daysSinceMonday);
    if (period === "Last Week") {
      endKey = startOfNewYorkCalendarDate(startCalendar) - 1;
      startCalendar.setUTCDate(startCalendar.getUTCDate() - 7);
    }
  } else if (period === "This Month" || period === "Last Month") {
    startCalendar.setUTCDate(1);
    if (period === "Last Month") {
      endKey = startOfNewYorkCalendarDate(startCalendar) - 1;
      startCalendar.setUTCMonth(startCalendar.getUTCMonth() - 1);
    }
  } else if (period === "This Quarter" || period === "Last Quarter") {
    startCalendar.setUTCDate(1);
    startCalendar.setUTCMonth(
      Math.floor(startCalendar.getUTCMonth() / 3) * 3,
    );
    if (period === "Last Quarter") {
      endKey = startOfNewYorkCalendarDate(startCalendar) - 1;
      startCalendar.setUTCMonth(startCalendar.getUTCMonth() - 3);
    }
  } else if (period === "This Year" || period === "Last Year") {
    startCalendar.setUTCMonth(0, 1);
    if (period === "Last Year") {
      endKey = startOfNewYorkCalendarDate(startCalendar) - 1;
      startCalendar.setUTCFullYear(startCalendar.getUTCFullYear() - 1);
    }
  }

  return {
    startKey: startOfNewYorkCalendarDate(startCalendar),
    endKey,
  };
}

export function isDateInDashboardPeriod(
  value: string,
  bounds: { startKey: number; endKey: number },
): boolean {
  const instant = new Date(value).getTime();
  if (Number.isNaN(instant)) return false;
  return instant >= bounds.startKey && instant <= bounds.endKey;
}

export function countVendorLists(
  returnedRecords: ReadonlyArray<{ recordsRequestId: string }>,
  recordsRequests: ReadonlyArray<{ id: string; stage: string }>,
): number {
  const stageOneRequestIds = new Set(
    recordsRequests
      .filter((request) => request.stage === "Stage 1")
      .map((request) => request.id),
  );

  return new Set(
    returnedRecords
      .map((record) => record.recordsRequestId)
      .filter((requestId) => stageOneRequestIds.has(requestId)),
  ).size;
}