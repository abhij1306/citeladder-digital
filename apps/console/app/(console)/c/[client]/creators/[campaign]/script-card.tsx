import { formatLocalDate, localDate, scriptText, type CreatorScript, type ScriptFacts } from "@citeladder/core";
import type { CreatorScriptRow } from "@citeladder/db";
import { Card, CardBody, CardHeader, CopyButton, Text } from "@citeladder/ui";
import type { ReactNode } from "react";
import { WriteScript } from "./write-script";

function Part({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <Text as="h3" variant="subheading" className="m-0">
        {title}
      </Text>
      {children}
    </section>
  );
}

function Lines({ items }: Readonly<{ items: readonly string[] }>) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {[...new Set(items)].map((item) => (
        <li key={item} className="border-l-2 border-border pl-3">
          <Text className="[overflow-wrap:anywhere]">{item}</Text>
        </li>
      ))}
    </ul>
  );
}

function Script({ script }: Readonly<{ script: CreatorScript }>) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-6">
        <Part title="Idea">
          <Text as="p" className="m-0 [overflow-wrap:anywhere]">
            {script.idea}
          </Text>
        </Part>
        <Part title="Openings to try">
          <Lines items={script.hooks} />
        </Part>
        {script.avoid.length === 0 ? null : (
          <Part title="Avoid">
            <Lines items={script.avoid} />
          </Part>
        )}
      </div>
      <Part title="Scenes">
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {script.scenes.map((scene, at) => (
            <li key={`${at + 1} ${scene.shot}`} className="flex min-w-0 flex-col gap-1 border-l-2 border-border pl-3">
              <Text className="[overflow-wrap:anywhere]">{`${at + 1}. ${scene.shot}`}</Text>
              {scene.says === null ? null : (
                <Text tone="secondary" className="[overflow-wrap:anywhere]">{`Say: ${scene.says}`}</Text>
              )}
              {scene.on_screen === null ? null : (
                <Text tone="secondary" className="[overflow-wrap:anywhere]">{`On screen: ${scene.on_screen}`}</Text>
              )}
            </li>
          ))}
        </ol>
      </Part>
    </div>
  );
}

function basisText(basis: ScriptFacts): string {
  const product = basis.product === null ? "" : `, ${basis.product.title}`;
  const ads =
    basis.ads.length === 0
      ? ". No past ads had enough views to learn from."
      : ` and the client's most clicked recent ads: ${basis.ads
          .map((ad) => `${ad.name} (${ad.click_rate_percent}% clicked)`)
          .join(", ")}. Clicks are not sales.`;
  return `Written from the brief${product}${ads}`;
}

function StateLine({ row }: Readonly<{ row: CreatorScriptRow | null }>) {
  if (row === null) {
    return (
      <Text as="p" tone="secondary" className="m-0">
        No script yet. AI writes an idea, several openings and the scenes from the brief, the product and the
        client&apos;s most clicked ads. No creator names or contact details are sent.
      </Text>
    );
  }
  switch (row.state) {
    case "writing":
      return (
        <Text as="p" role="status" className="m-0 flex items-center gap-2">
          <span aria-hidden className="size-2 animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
          {"The script is being written. Reload the page in a minute."}
        </Text>
      );
    case "failed":
      return (
        <Text as="p" role="alert" className="m-0 text-negative">
          {row.error}
        </Text>
      );
    case "ready":
      return null;
    default: {
      const unreachable: never = row.state;
      return unreachable;
    }
  }
}

export function ScriptCard({
  scope,
  row,
  timeZone,
}: Readonly<{
  scope: { readonly clientId: string; readonly campaignId: string };
  row: CreatorScriptRow | null;
  timeZone: string;
}>) {
  const script = row?.script ?? null;
  const ready = row?.state === "ready";
  return (
    <Card aria-labelledby="campaign-script">
      <CardHeader
        titleId="campaign-script"
        title="Video script"
        meta={ready ? `AI draft, ${formatLocalDate(localDate(row.updatedAt, timeZone))}. Check every claim` : undefined}
        actions={script === null ? undefined : <CopyButton value={scriptText(script)} label="Copy script" />}
      />
      <CardBody className="flex flex-col gap-4">
        <StateLine row={row} />
        {script === null ? null : <Script script={script} />}
        {script === null || row?.basis === null || row?.basis === undefined ? null : (
          <Text as="p" variant="caption" tone="secondary" className="m-0 [overflow-wrap:anywhere]">
            {basisText(row.basis)}
          </Text>
        )}
        <WriteScript {...scope} again={script !== null} />
      </CardBody>
    </Card>
  );
}
