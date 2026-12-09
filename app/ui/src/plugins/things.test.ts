import { describe, expect, it } from "vitest";
import { thingsLine } from "./things";

describe("Your things' voice line", () => {
  it("says all is in hand only when every tile was shown", () => {
    expect(thingsLine(3, 0, ", sir")).toBe("All in hand, sir.");
    expect(thingsLine(3, 1, ", sir")).toBe(
      "One of your things could not be shown just now, sir; the rest are in hand.",
    );
    expect(thingsLine(3, 2, "")).toBe("2 of your things could not be shown just now; the rest are in hand.");
    expect(thingsLine(3, 3, ", sir")).toBe("Your things could not be shown just now, sir.");
  });
});
