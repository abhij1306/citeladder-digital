import type { SourceTestStep } from "@citeladder/core";
import { Badge, Button, Text } from "@citeladder/ui";
import { STEP_LOOK, type SourceAnswer } from "@/lib/source-view";

export function TestSteps({ steps }: Readonly<{ steps: readonly SourceTestStep[] }>) {
  return (
    <ul aria-label="Test results" className="m-0 flex list-none flex-col gap-3 p-0">
      {steps.map((step) => (
        <li key={step.name} className="flex min-w-0 items-start gap-3">
          <span className="flex w-20 shrink-0">
            <Badge tone={STEP_LOOK[step.state].tone}>{STEP_LOOK[step.state].word}</Badge>
          </span>
          <span className="flex min-w-0 flex-col">
            <Text variant="label">{step.name}</Text>
            <Text tone="secondary" className="break-words">
              {step.detail}
            </Text>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function answerText(answer: SourceAnswer, name: string): string {
  switch (answer.kind) {
    case "pending":
      return `${name} is saved. The test is still running. Reload the page in a minute to see its result.`;
    case "not_tested":
      return `${name} is saved, but the test did not run. Check that the worker is running, then test it again.`;
    case "tested":
      return answer.steps.some((step) => step.state === "failed")
        ? `${name} is saved, but the test failed. Nothing loads until it passes.`
        : `${name} is connected. The first load has started and can take a few hours for a large account.`;
    default: {
      const unreachable: never = answer;
      return unreachable;
    }
  }
}

export function TestResult({
  answer,
  name,
  close,
  edit,
}: Readonly<{ answer: SourceAnswer; name: string; close: () => void; edit: () => void }>) {
  const failed = answer.kind === "tested" && answer.steps.some((step) => step.state === "failed");
  return (
    <div className="flex flex-col gap-4">
      <Text as="p" role="status" className="m-0">
        {answerText(answer, name)}
      </Text>
      {answer.kind === "tested" ? <TestSteps steps={answer.steps} /> : null}
      <div className="flex justify-end gap-2">
        {failed ? <Button onClick={edit}>Enter them again</Button> : null}
        <Button variant="primary" onClick={close}>
          Done
        </Button>
      </div>
    </div>
  );
}
