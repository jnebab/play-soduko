import { beforeEach, describe, expect, it } from "vitest";
import { getIdentity } from "./identity.js";

beforeEach(() => localStorage.clear());

describe("getIdentity", () => {
  it("is the same player on every visit", () => {
    const first = getIdentity();
    expect(first.key).toMatch(/^[0-9a-f]{32}$/);
    expect(getIdentity()).toEqual(first);
  });

  it("replaces an old id that opponents have seen, keeping the name", () => {
    localStorage.setItem("sudoku.identity", JSON.stringify({ id: "seen-by-all", handle: "Ann" }));
    const identity = getIdentity();
    expect(identity.handle).toBe("Ann");
    expect(JSON.stringify(identity)).not.toContain("seen-by-all");
  });

  it("survives damaged storage", () => {
    localStorage.setItem("sudoku.identity", "{oops");
    expect(getIdentity().key).toHaveLength(32);
  });
});
