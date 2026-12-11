import { addDays, businessDays, evaluateRequest, parseISODate, todayISO } from "../../src/lib/pto";

const ctx = { today: "2026-12-11", holidays: new Set(["2026-12-24", "2026-12-25"]), hoursPerDay: 8, available: 80 };

describe("parseISODate", () => {
  it("accepts real calendar dates only", () => {
    expect(parseISODate("2026-12-11")?.toISOString()).toBe("2026-12-11T00:00:00.000Z");
    expect(parseISODate("2026-02-30")).toBeNull();
    expect(parseISODate("12/11/2026")).toBeNull();
    expect(parseISODate("")).toBeNull();
  });
});

describe("businessDays", () => {
  it("skips weekends", () => {
    // Fri Dec 11 to Mon Dec 14: Friday and Monday only
    expect(businessDays("2026-12-11", "2026-12-14")).toEqual(["2026-12-11", "2026-12-14"]);
  });

  it("skips company holidays", () => {
    // Mon Dec 21 to Mon Dec 28, with Dec 24 and 25 as holidays: 21, 22, 23, 28
    expect(businessDays("2026-12-21", "2026-12-28", ctx.holidays)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-28"]);
  });

  it("returns nothing for a reversed range", () => {
    expect(businessDays("2026-12-15", "2026-12-14")).toEqual([]);
  });

  it("handles a range that crosses a month and year boundary", () => {
    expect(businessDays("2026-12-31", "2027-01-04")).toEqual(["2026-12-31", "2027-01-01", "2027-01-04"]);
  });
});

describe("evaluateRequest", () => {
  it("prices a valid request in hours and shows what is left", () => {
    const r = evaluateRequest({ leaveType: "VACATION", startDate: "2026-12-21", endDate: "2026-12-28" }, ctx);
    expect(r.errors).toEqual([]);
    expect(r.hours).toBe(32);
    expect(r.remainingAfter).toBe(48);
  });

  it("uses the employee's own hours per day (part-time)", () => {
    const r = evaluateRequest({ leaveType: "VACATION", startDate: "2026-12-14", endDate: "2026-12-15" }, { ...ctx, hoursPerDay: 6 });
    expect(r.hours).toBe(12);
  });

  it("rejects requests that start in the past", () => {
    const r = evaluateRequest({ leaveType: "SICK", startDate: "2026-12-10", endDate: "2026-12-10" }, ctx);
    expect(r.errors).toContain("Time off can't start in the past.");
  });

  it("rejects an end date before the start date", () => {
    const r = evaluateRequest({ leaveType: "VACATION", startDate: "2026-12-16", endDate: "2026-12-15" }, ctx);
    expect(r.errors).toContain("End date must be on or after the start date.");
  });

  it("rejects a request that only covers a weekend or holiday", () => {
    const r = evaluateRequest({ leaveType: "VACATION", startDate: "2026-12-24", endDate: "2026-12-27" }, ctx);
    expect(r.hours).toBe(0);
    expect(r.errors[0]).toMatch(/weekends or company holidays/);
  });

  it("rejects a request larger than the available balance", () => {
    const r = evaluateRequest({ leaveType: "VACATION", startDate: "2026-12-14", endDate: "2026-12-18" }, { ...ctx, available: 24 });
    expect(r.hours).toBe(40);
    expect(r.remainingAfter).toBe(-16);
    expect(r.errors).toContain("This needs 40h but only 24h of vacation is available.");
  });

  it("caps a single request at 20 business days", () => {
    const r = evaluateRequest({ leaveType: "VACATION", startDate: "2027-02-01", endDate: "2027-03-05" }, { ...ctx, available: 1000 });
    expect(r.errors).toContain("A single request can cover at most 20 business days.");
  });

  it("asks for both dates", () => {
    const r = evaluateRequest({ leaveType: "VACATION", startDate: "", endDate: "" }, ctx);
    expect(r.errors).toEqual(["Start date is required.", "End date is required."]);
  });
});

describe("date helpers", () => {
  it("adds days across month ends", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });

  it("computes today in a given time zone", () => {
    // 02:00 UTC on Dec 12 is still Dec 11 in New York
    expect(todayISO("America/New_York", new Date("2026-12-12T02:00:00Z"))).toBe("2026-12-11");
  });
});
