import { describe, expect, it } from "vitest";
import { stageAnswers } from "./lead-upload";

describe("stageAnswers", () => {
  it("returns each word's stage once every word has one", () => {
    const chosen = new Map([
      ["Counselled", "qualified"],
      ["Enrolled", "won"],
    ]);
    expect(stageAnswers(["Counselled", "Enrolled"], chosen)).toEqual({
      kind: "complete",
      stages: { Counselled: "qualified", Enrolled: "won" },
    });
  });

  it("names the words still without a stage", () => {
    expect(stageAnswers(["Counselled", "Enrolled"], new Map([["Counselled", ""]]))).toEqual({
      kind: "missing",
      words: ["Counselled", "Enrolled"],
    });
  });

  it("is complete when the file raised no question", () => {
    expect(stageAnswers([], new Map())).toEqual({ kind: "complete", stages: {} });
  });
});
