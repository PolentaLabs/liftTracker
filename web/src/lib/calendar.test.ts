// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test } from "vitest";
import { calendar, dayKey, levelOf, monthGrid, quartiles } from "./calendar";

const TODAY = new Date(2026, 11, 24, 10); // a Thursday

test("a year is 53 weeks from Monday, up to today", () => {
  const { weeks, months } = calendar(new Map([["2026-12-23", 60]]), TODAY);
  expect(weeks).toHaveLength(53);
  expect(weeks[0]).toHaveLength(7);
  expect(weeks[0]![0]!.date.getDay()).toBe(1);
  expect(weeks.at(-1)!.map((d) => d.key)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
  expect(weeks.at(-1)![2]).toMatchObject({ value: 60, level: 1 });
  expect(months.map((m) => m.date.getMonth())).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
});

test("a year back ends with the week the later one starts with", () => {
  const { weeks } = calendar(new Map(), TODAY, 1);
  expect(weeks).toHaveLength(53);
  expect(weeks.at(-1)!.map((d) => d.key)).toEqual(calendar(new Map(), TODAY).weeks[0]!.map((d) => d.key));
});

test("the days with training split into four levels on the person's own scale", () => {
  const limits = quartiles([0, 0, 10, 20, 30, 40, 50, 60, 70, 80]);
  expect(limits).toEqual([20, 40, 60]);
  expect([0, 10, 20, 21, 60, 80].map((v) => levelOf(v, limits))).toEqual([0, 1, 1, 2, 3, 4]);
  expect(quartiles([])).toEqual([0, 0, 0]);
});

test("the key of a day is its local date", () => {
  expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
});

test("a month has its whole weeks from Monday, across the days of the months beside it", () => {
  const january = monthGrid(new Date(2027, 0, 1));
  expect(january).toHaveLength(5);
  expect(dayKey(january[0]![0]!)).toBe("2026-12-28");
  expect(dayKey(january.at(-1)!.at(-1)!)).toBe("2027-01-31");
  // Four whole weeks, and six with the change of the hour in between.
  expect(monthGrid(new Date(2027, 1, 1))).toHaveLength(4);
  expect(monthGrid(new Date(2026, 2, 1))).toHaveLength(6);
  expect(monthGrid(new Date(2026, 2, 1)).flat().every((d, i, all) => i === 0 || dayKey(d) !== dayKey(all[i - 1]!))).toBe(true);
});
