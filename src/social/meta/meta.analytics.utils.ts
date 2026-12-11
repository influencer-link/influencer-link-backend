export type MetaAnalyticsErrorCode =
  | "TOKEN_EXPIRED"
  | "PERMISSION_DENIED"
  | "RATE_LIMITED"
  | "INVALID_REQUEST"
  | "TEMPORARY"
  | "TIMEOUT"
  | "PROVIDER_ERROR"
  | "UNSUPPORTED_METRIC"
  | "NOT_CONFIGURED";

type MetaRequest = [string, string, Record<string, string>];

type MetaInsightValue = {
  value?: unknown;
  end_time?: string;
  dimension_values?: string[];
};

type MetaInsight = {
  name?: string;
  values?: MetaInsightValue[];
  total_value?: {
    value?: unknown;
    breakdowns?: Array<{
      dimension_keys?: string[];
      results?: MetaInsightValue[];
    }>;
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function insightRows(payload: unknown): MetaInsight[] {
  if (!isRecord(payload) || !Array.isArray(payload.data)) return [];
  return payload.data.filter(isRecord) as MetaInsight[];
}

export function graphDateRangeParams(since: string, until: string) {
  const toTimestamp = (date: string, endOfDay: boolean) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new Error("Meta date range must use YYYY-MM-DD.");
    }

    const parsed = new Date(`${date}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new Error("Meta date range contains an invalid calendar date.");
    }
    if (endOfDay) parsed.setUTCHours(23, 59, 59, 999);
    return String(Math.floor(parsed.getTime() / 1000));
  };

  const start = toTimestamp(since, false);
  const end = toTimestamp(until, true);
  if (Number(start) > Number(end)) {
    throw new Error("Meta date range start must not be after its end.");
  }
  return { since: start, until: end };
}

export function buildInstagramInsightRequests(
  instagramId: string,
  since: string,
  until: string,
): MetaRequest[] {
  const path = `/${instagramId}/insights`;
  const range = graphDateRangeParams(since, until);
  const periodMetrics = [
    ["views", "views"],
    ["accountsEngaged", "accounts_engaged"],
    ["interactions", "total_interactions"],
    ["profileViews", "profile_views"],
    ["websiteClicks", "website_clicks"],
    ["followsAndUnfollows", "follows_and_unfollows"],
  ] as const;

  return [
    ["reachDaily", path, {
      metric: "reach",
      period: "day",
      metric_type: "time_series",
      ...range,
    }],
    ["reachTotal", path, {
      metric: "reach",
      period: "day",
      metric_type: "total_value",
      ...range,
    }],
    ...periodMetrics.map(([key, metric]) => [key, path, {
      metric,
      period: "day",
      metric_type: "total_value",
      ...range,
    }] as MetaRequest),
    ["followerCount", path, {
      metric: "follower_count",
      period: "day",
      ...range,
    }],
    ["onlineFollowers", path, {
      metric: "online_followers",
      period: "lifetime",
    }],
    ["followerAgeGender", path, {
      metric: "follower_demographics",
      period: "lifetime",
      timeframe: "this_month",
      metric_type: "total_value",
      breakdown: "age,gender",
    }],
    ["followerCountry", path, {
      metric: "follower_demographics",
      period: "lifetime",
      timeframe: "this_month",
      metric_type: "total_value",
      breakdown: "country",
    }],
    ["followerCity", path, {
      metric: "follower_demographics",
      period: "lifetime",
      timeframe: "this_month",
      metric_type: "total_value",
      breakdown: "city",
    }],
    ["reachedAgeGender", path, {
      metric: "reached_audience_demographics",
      period: "lifetime",
      timeframe: "this_month",
      metric_type: "total_value",
      breakdown: "age,gender",
    }],
    ["engagedAgeGender", path, {
      metric: "engaged_audience_demographics",
      period: "lifetime",
      timeframe: "this_month",
      metric_type: "total_value",
      breakdown: "age,gender",
    }],
  ];
}

export function insightTotal(payload: unknown, names: string[]): number | null {
  for (const row of insightRows(payload)) {
    if (!row.name || !names.includes(row.name)) continue;
    const total = numberOrNull(row.total_value?.value);
    if (total !== null) return total;

    const legacyValue = row.values?.length === 1 ? row.values[0] : undefined;
    if (legacyValue && !legacyValue.end_time) {
      const value = numberOrNull(legacyValue.value);
      if (value !== null) return value;
    }
  }
  return null;
}

export function insightSeries(payload: unknown, names: string[]) {
  const byDate = new Map<string, number>();
  for (const row of insightRows(payload)) {
    if (!row.name || !names.includes(row.name)) continue;
    for (const point of row.values ?? []) {
      const value = numberOrNull(point.value);
      if (value === null || !point.end_time) continue;
      const date = point.end_time.slice(0, 10);
      byDate.set(date, (byDate.get(date) ?? 0) + value);
    }
  }
  return byDate;
}

export function breakdownRows(payload: unknown) {
  const rows: Array<{ label: string; group: string | null; value: number }> = [];
  const appendObjectValues = (value: unknown) => {
    if (!isRecord(value)) return;
    for (const [label, raw] of Object.entries(value)) {
      const count = numberOrNull(raw);
      if (count !== null) {
        rows.push({
          label,
          group: label.includes(".") ? label.split(".", 1)[0] ?? null : null,
          value: count,
        });
      }
    }
  };
  for (const metric of insightRows(payload)) {
    for (const breakdown of metric.total_value?.breakdowns ?? []) {
      for (const point of breakdown.results ?? []) {
        const value = numberOrNull(point.value);
        const dimensions = (point.dimension_values ?? [])
          .filter((dimension, index) => {
            const key = breakdown.dimension_keys?.[index]?.toLowerCase();
            return key !== "timeframe" && !/^(this_month|this_week|last_\d+_days|prev_month)$/i.test(dimension);
          });
        if (value === null || dimensions.length === 0) continue;
        rows.push({
          label: dimensions.join(" · "),
          group: dimensions.length > 1 ? dimensions[0] ?? null : null,
          value,
        });
      }
    }
    appendObjectValues(metric.total_value?.value);
    for (const point of metric.values ?? []) {
      const value = numberOrNull(point.value);
      const dimensions = (point.dimension_values ?? [])
        .filter((dimension) => !/^(this_month|this_week|last_\d+_days|prev_month)$/i.test(dimension));
      if (value !== null && dimensions.length) {
        rows.push({
          label: dimensions.join(" · "),
          group: dimensions.length > 1 ? dimensions[0] ?? null : null,
          value,
        });
      } else {
        appendObjectValues(point.value);
      }
    }
  }
  return rows;
}

export function classifyMetaApiError(
  status: number,
  graphError: unknown,
): { errorCode: MetaAnalyticsErrorCode; message: string } {
  const code = isRecord(graphError) ? numberOrNull(graphError.code) : null;

  if (code === 190) {
    return {
      errorCode: "TOKEN_EXPIRED",
      message: "Meta access token expired or is invalid. Reconnect Meta.",
    };
  }
  if (code === 10 || code === 200) {
    return {
      errorCode: "PERMISSION_DENIED",
      message: "Meta denied access. Confirm the granted permissions and Page access.",
    };
  }
  if (status === 429 || [4, 17, 32, 613, 80001].includes(code ?? -1)) {
    return {
      errorCode: "RATE_LIMITED",
      message: "Meta rate limit reached. Wait briefly, then try again.",
    };
  }
  if (code === 100 || status === 400) {
    return {
      errorCode: "INVALID_REQUEST",
      message: "Meta rejected this metric or request parameter.",
    };
  }
  if (status >= 500) {
    return {
      errorCode: "TEMPORARY",
      message: "Meta is temporarily unavailable. Try again.",
    };
  }
  return {
    errorCode: "PROVIDER_ERROR",
    message: "Meta could not provide this data.",
  };
}

export function filterItemsByDateRange<T extends Record<string, unknown>>(
  items: T[],
  since: string,
  until: string,
): T[] {
  const start = new Date(`${since}T00:00:00.000Z`).getTime();
  const end = new Date(`${until}T23:59:59.999Z`).getTime();
  return items.filter((item) => {
    const publishedAt = item.timestamp ?? item.created_time;
    if (typeof publishedAt !== "string") return false;
    const timestamp = new Date(publishedAt).getTime();
    return Number.isFinite(timestamp) && timestamp >= start && timestamp <= end;
  });
}

export function sanitizeMetaPayload<T>(value: T, secrets: string[] = []): T {
  const sanitize = (current: unknown): unknown => {
    if (typeof current === "string") {
      let sanitized = current;
      for (const secret of secrets) {
        if (secret) sanitized = sanitized.split(secret).join("[redacted]");
      }
      return sanitized.replace(
        /([?&](?:access_token|appsecret_proof|client_secret)=)[^&\s]+/gi,
        "$1[redacted]",
      );
    }
    if (Array.isArray(current)) return current.map(sanitize);
    if (!isRecord(current)) return current;
    return Object.fromEntries(
      Object.entries(current)
        .filter(([key]) =>
          !/^(?:access[_-]?token|(?:page|user)[_-]?access[_-]?token|app[_-]?secret(?:[_-]?proof)?|client[_-]?secret|authorization)$/i.test(
            key,
          ),
        )
        .map(([key, nested]) => [key, sanitize(nested)]),
    );
  };
  return sanitize(value) as T;
}
