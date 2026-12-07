import { describe, expect, it } from "vitest";
import { ago, setlistTitle } from "./labels";

describe("ago", () => {
  const now = Date.UTC(2026, 11, 7);
  it("rounds down to the largest whole unit", () => {
    expect(ago(now - 10_000, now)).toBe("just now");
    expect(ago(now - 60_000, now)).toBe("1 minute ago");
    expect(ago(now - 5 * 3600_000, now)).toBe("5 hours ago");
    expect(ago(now - 15 * 86400_000, now)).toBe("2 weeks ago");
    expect(ago(now - 400 * 86400_000, now)).toBe("1 year ago");
  });
  it("treats future times as now", () => {
    expect(ago(now + 5000, now)).toBe("just now");
  });
});

describe("setlistTitle", () => {
  it("falls back to the date for an unnamed list", () => {
    expect(setlistTitle("  Morning ", "2026-12-13")).toBe("Morning");
    expect(setlistTitle("", "2026-12-13")).toBe("Set list for 2026-12-13");
  });
});
