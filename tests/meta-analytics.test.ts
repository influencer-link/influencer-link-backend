import assert from "node:assert/strict";
import test from "node:test";
import {
  breakdownRows,
  buildInstagramInsightRequests,
  classifyMetaApiError,
  filterItemsByDateRange,
  graphDateRangeParams,
  insightSeries,
  insightTotal,
  sanitizeMetaPayload,
} from "../src/social/meta/meta.analytics.utils.js";

test("converts inclusive date-only ranges to Unix timestamps", () => {
  const range = graphDateRangeParams("2026-03-01", "2026-03-02");
  assert.equal(new Date(Number(range.since) * 1000).toISOString(), "2026-03-01T00:00:00.000Z");
  assert.equal(new Date(Number(range.until) * 1000).toISOString(), "2026-03-02T23:59:59.000Z");
});

test("builds documented Instagram metric parameters without follow-type breakdown", () => {
  const requests = buildInstagramInsightRequests("ig-account", "2026-03-01", "2026-03-02");
  const get = (key: string) => requests.find(([requestKey]) => requestKey === key)?.[2];

  assert.equal(get("views")?.metric_type, "total_value");
  assert.equal(get("accountsEngaged")?.metric_type, "total_value");
  assert.equal(get("interactions")?.metric_type, "total_value");
  assert.equal(get("profileViews")?.metric_type, "total_value");
  assert.equal(get("websiteClicks")?.metric_type, "total_value");
  assert.equal(get("followsAndUnfollows")?.metric_type, "total_value");
  assert.equal(get("followsAndUnfollows")?.breakdown, undefined);
  assert.equal(get("reachedAgeGender")?.timeframe, "this_month");
  assert.equal(get("engagedAgeGender")?.timeframe, "this_month");
  assert.equal(get("followerAgeGender")?.breakdown, "age,gender");
  assert.equal(get("followerCountry")?.breakdown, "country");
  assert.equal(get("followerCity")?.breakdown, "city");
  assert.equal(get("reachDaily")?.metric_type, "time_series");
  assert.equal(get("reachTotal")?.metric_type, "total_value");
});

test("parses totals, daily series, and demographic breakdowns without turning missing values into zero", () => {
  const totalPayload = {
    data: [{
      name: "reach",
      total_value: { value: 12 },
      values: [{ value: 99, end_time: "2026-03-01T00:00:00+0000" }],
    }],
  };
  assert.equal(insightTotal(totalPayload, ["reach"]), 12);
  assert.equal(insightTotal({
    data: [{ name: "reach", total_value: { value: 0 } }],
  }, ["reach"]), 0);
  assert.equal(insightTotal({ data: [] }, ["reach"]), null);

  const timeSeriesPayload = {
    data: [{
      name: "reach",
      values: [
        { value: 0, end_time: "2026-03-01T00:00:00+0000" },
        { value: 4, end_time: "2026-03-02T00:00:00+0000" },
      ],
    }],
  };
  assert.deepEqual([...insightSeries(timeSeriesPayload, ["reach"])], [
    ["2026-03-01", 0],
    ["2026-03-02", 4],
  ]);
  assert.equal(insightTotal(timeSeriesPayload, ["reach"]), null);

  assert.deepEqual(breakdownRows({
    data: [{
      name: "follower_demographics",
      total_value: {
        breakdowns: [{
          dimension_keys: ["timeframe", "age", "gender"],
          results: [{
            dimension_values: ["THIS_MONTH", "25-34", "FEMALE"],
            value: 0,
          }],
        }],
      },
    }],
  }), [{ label: "25-34 · FEMALE", group: "25-34", value: 0 }]);

  assert.deepEqual(breakdownRows({
    data: [{
      name: "page_follows_country",
      values: [{ value: { US: 3, CA: 1 } }],
    }],
  }), [
    { label: "US", group: null, value: 3 },
    { label: "CA", group: null, value: 1 },
  ]);
});

test("classifies expired tokens, permission errors, rate limits, and invalid requests", () => {
  assert.equal(classifyMetaApiError(400, { code: 190 }).errorCode, "TOKEN_EXPIRED");
  assert.equal(classifyMetaApiError(400, { code: 200 }).errorCode, "PERMISSION_DENIED");
  assert.equal(classifyMetaApiError(429, {}).errorCode, "RATE_LIMITED");
  assert.equal(classifyMetaApiError(400, { code: 100 }).errorCode, "INVALID_REQUEST");
});

test("filters content by the selected inclusive UTC range", () => {
  const items = [
    { id: "before", created_time: "2026-02-28T23:59:59Z" },
    { id: "start", created_time: "2026-03-01T00:00:00Z" },
    { id: "end", timestamp: "2026-03-02T23:59:59Z" },
    { id: "after", timestamp: "2026-03-03T00:00:00Z" },
    { id: "unknown" },
  ];

  assert.deepEqual(
    filterItemsByDateRange(items, "2026-03-01", "2026-03-02").map(({ id }) => id),
    ["start", "end"],
  );
});

test("redacts access tokens from provider payloads", () => {
  const safe = sanitizeMetaPayload({
    paging: { next: "https://graph.facebook.com/path?access_token=secret" },
    access_token: "secret",
    pageAccessToken: "page-secret",
    user_access_token: "user-secret",
    client_secret: "app-secret",
    authorization: "Bearer secret",
  }, ["secret"]);
  assert.deepEqual(safe, {
    paging: { next: "https://graph.facebook.com/path?access_token=[redacted]" },
  });
});
