import assert from "node:assert/strict";
import test from "node:test";
import { DATE_FORMATS, formatDate, todayIso } from "../src/lib/dateFormat";

test("formats a calendar date in every numeric format", () => {
  assert.equal(formatDate("2026-09-05", "DD.MM.YYYY"), "05.09.2026");
  assert.equal(formatDate("2026-09-05", "DD/MM/YYYY"), "05/09/2026");
  assert.equal(formatDate("2026-09-05", "MM/DD/YYYY"), "09/05/2026");
  assert.equal(formatDate("2026-09-05", "YYYY-MM-DD"), "2026-09-05");
});

test("long formats spell out the month without shifting the day", () => {
  assert.equal(formatDate("2026-01-01", "long-en"), "1 January 2026");
  assert.equal(formatDate("2026-12-31", "long-en"), "31 December 2026");
  assert.equal(formatDate("2026-09-28", "long-hy"), "28 սեպտեմբերի, 2026 թ.");
});

test("rejects malformed or impossible dates", () => {
  for (const f of DATE_FORMATS) {
    assert.equal(formatDate("2026-02-30", f.value), "");
    assert.equal(formatDate("28.09.2026", f.value), "");
    assert.equal(formatDate("", f.value), "");
  }
});

test("today is taken from local time", () => {
  assert.equal(todayIso(new Date(2026, 8, 28, 23, 59)), "2026-09-28");
  assert.equal(todayIso(new Date(2026, 0, 3, 0, 0)), "2026-01-03");
});
