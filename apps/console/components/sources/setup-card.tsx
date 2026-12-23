import { Badge, Card, CardFlush, CardHeader, Text } from "@citeladder/ui";
import type { Setup } from "@/lib/source-view";
import { ConnectSource, ManageSource } from "./source-dialogs";

export function SetupCard({ clientId, setup, admin }: Readonly<{ clientId: string; setup: Setup; admin: boolean }>) {
  const next = setup.steps.find((step) => step.stored === null && !step.status.settled);
  return (
    <Card aria-labelledby="setup-title">
      <CardHeader
        titleId="setup-title"
        title="Connect accounts"
        meta={`${setup.steps.filter((step) => step.status.settled).length} of ${setup.steps.length} connected`}
      />
      <Text as="p" tone="secondary" className="m-0 px-4 pt-1">
        {setup.intro}
      </Text>
      <CardFlush>
        <ul className="m-0 list-none p-0">
          {setup.steps.map((step) => (
            <li
              key={step.source}
              className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-t px-4 py-3 sm:flex-nowrap"
            >
              <span className="flex min-w-0 flex-1 basis-60 flex-col">
                <Text variant="label">{step.name}</Text>
                <Text tone="secondary" className="break-words">
                  {step.status.detail === "" ? step.why : step.status.detail}
                </Text>
              </span>
              <Badge tone={step.status.tone}>{step.status.word}</Badge>
              {step.stored === null ? (
                <ConnectSource clientId={clientId} view={step} admin={admin} first={step === next} />
              ) : (
                <ManageSource clientId={clientId} view={step} stored={step.stored} admin={admin} />
              )}
            </li>
          ))}
        </ul>
      </CardFlush>
    </Card>
  );
}
