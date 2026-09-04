export type DashboardPeriod =
  | "Today"
  | "This Week"
  | "This Month"
  | "This Quarter";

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

export function getDashboardPeriodBounds(
  period: DashboardPeriod,
  now = new Date(),
): { startKey: number; endKey: number } {
  const nowParts = getNewYorkParts(now);
  if (!nowParts) {
    return { startKey: Number.POSITIVE_INFINITY, endKey: Number.NEGATIVE_INFINITY };
  }

  const startCalendar = new Date(
    Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day),
  );

  if (period === "This Week") {
    const weekday = startCalendar.getUTCDay();
    const daysSinceMonday = weekday === 0 ? 6 : weekday - 1;
    startCalendar.setUTCDate(startCalendar.getUTCDate() - daysSinceMonday);
  } else if (period === "This Month") {
    startCalendar.setUTCDate(1);
  } else if (period === "This Quarter") {
    startCalendar.setUTCDate(1);
    startCalendar.setUTCMonth(
      Math.floor(startCalendar.getUTCMonth() / 3) * 3,
    );
  }

  return {
    startKey: newYorkLocalTimeToInstant({
      year: startCalendar.getUTCFullYear(),
      month: startCalendar.getUTCMonth() + 1,
      day: startCalendar.getUTCDate(),
      hour: 0,
      minute: 0,
      second: 0,
    }),
    endKey: now.getTime(),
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