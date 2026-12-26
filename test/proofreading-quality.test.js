// @vitest-environment node
import { describe, expect, it } from "vitest";
import { compareScores, expandPair, scorePair } from "../tools/proofreading-quality.mjs";
import corpus from "./fixtures/proofreading-quality.synthetic.json";
import baseline from "./fixtures/proofreading-quality-baseline.json";

describe("proofreading quality benchmark", () => {
  it("scores the marked mistake separately from unrelated edits and advice", () => {
    const sample = expandPair("😀 Fix {teh|the} sign.");
    const startIndex = sample.input.indexOf("teh");
    const primary = { startIndex, endIndex: startIndex + 3, correction: "the" };
    const advice = { ...primary, correction: null, suggestions: [] };
    const other = { startIndex: 3, endIndex: 6, correction: "Check" };
    expect(scorePair(sample, [advice, other], [advice, other])).toEqual({ result: "missed", falsePositives: 1 });
    expect(scorePair(sample, [primary, other], [advice])).toEqual({ result: "primary", falsePositives: 0 });
    const wrong = { ...primary, correction: "ten" };
    expect(scorePair(sample, [wrong], []).result).toBe("flagged");
    const alternative = { ...wrong, suggestions: [{ replacement: "the" }] };
    expect(scorePair(sample, [alternative], []).result).toBe("alternative");
  });

  it.each([["Hello,{| }you", " "], ["Stop{ |}!", ""]])("scores single insertions and deletions in %s", (pair, correction) => {
    const sample = expandPair(pair);
    expect(scorePair(sample, [{ startIndex: sample.start, endIndex: sample.end, correction }], []).result)
      .toBe("primary");
  });

  it("reports both gains and regressions even when the overall score is unchanged", () => {
    const ok = { result: "primary", falsePositives: 0 };
    const miss = { result: "missed", falsePositives: 1 };
    const delta = compareScores({ a: ok, b: miss, old: ok }, { a: miss, b: ok, extra: ok });
    expect(delta.improvements).toHaveLength(2);
    expect(delta.regressions).toHaveLength(2);
    expect(delta.removed).toEqual(["old"]);
    expect(delta.added).toEqual(["extra"]);
  });

  it("covers both sides of each pair with unique sentences and a reviewed baseline", () => {
    const sentences = new Set();
    for (const { dialect, pairs } of corpus.groups) {
      for (const pair of pairs) {
        const { input, target } = expandPair(pair);
        for (const text of [input, target]) {
          expect(sentences.has(text), text).toBe(false);
          sentences.add(text);
        }
        expect(baseline.scores[`${dialect} | ${pair}`]).toBeDefined();
      }
    }
    expect(sentences.size).toBeGreaterThanOrEqual(200);
  });
});
