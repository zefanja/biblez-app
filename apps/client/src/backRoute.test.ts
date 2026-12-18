import { describe, expect, it } from "vitest";
import { backAction } from "./backRoute";

describe("Android back gesture", () => {
  it("leaves the app only from Today (or the welcome screen)", () => {
    expect(backAction([], false, true)).toBe("exit");
    expect(backAction(["welcome"], false, true)).toBe("exit");
  });

  it("goes to Today from the other tabs and from studying", () => {
    for (const page of ["verses", "progress", "settings"]) expect(backAction([page], false, true)).toBe("home");
    expect(backAction(["study", "c1"], false, true)).toBe("home");
    expect(backAction(["study"], false, false)).toBe("home");
  });

  it("goes back one step from pages opened from a tab, else to Today", () => {
    expect(backAction(["verse", "c1"], false, true)).toBe("back");
    expect(backAction(["add"], false, true)).toBe("back");
    expect(backAction(["account"], false, false)).toBe("home");
  });

  it("closes an open dialog first", () => {
    expect(backAction([], true, false)).toBe("closeDialog");
    expect(backAction(["settings"], true, true)).toBe("closeDialog");
  });
});
