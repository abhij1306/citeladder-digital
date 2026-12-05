import { LIMITS } from "@citeladder/core";

const WORD = /[\p{L}\p{N}%]+/gu;
const SENTENCE_END = /(?<=[.!?:;])\s+/;

function wordsOf(text: string): readonly string[] {
  return text.toLowerCase().match(WORD) ?? [];
}

export function sentencesOf(text: string): readonly string[] {
  return text
    .split(SENTENCE_END)
    .map((sentence) => wordsOf(sentence).join(" "))
    .filter((sentence) => sentence !== "");
}

function runsOf(text: string): readonly string[] {
  const words = wordsOf(text);
  const size = LIMITS.copiedRunWords;
  return words.length < size
    ? []
    : Array.from({ length: words.length - size + 1 }, (_, start) => words.slice(start, start + size).join(" "));
}

export function copiedFrom(text: string, copies: readonly string[]): readonly string[] {
  const sentences = new Set(copies.flatMap(sentencesOf));
  const runs = new Set(copies.flatMap(runsOf));
  return [
    ...new Set([
      ...sentencesOf(text).filter((sentence) => sentences.has(sentence)),
      ...runsOf(text).filter((run) => runs.has(run)),
    ]),
  ];
}
