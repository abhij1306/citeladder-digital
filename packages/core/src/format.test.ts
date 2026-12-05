import { describe, expect, it } from "vitest";
import { tidyPercents } from "./format.ts";

describe("tidyPercents", () => {
  it("joins a percent sign to its number the way the Console writes it", () => {
    expect(tidyPercents("41 % over-claimed, loses 22\u00a0% and 7\u202f% more")).toBe(
      "41% over-claimed, loses 22% and 7% more",
    );
  });

  it("leaves text without a spaced percent alone", () => {
    expect(tidyPercents("41% of 58 orders, up 3 points")).toBe("41% of 58 orders, up 3 points");
  });
});
