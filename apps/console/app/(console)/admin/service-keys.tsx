import {
  DEFAULT_TIMEZONE,
  formatInr,
  paiseToRupees,
  SERVICE_KEY_SECRET,
  SERVICE_KEYS,
  type MediaGeneratorConfig,
  type ServiceKey,
} from "@citeladder/core";
import {
  Absence,
  Badge,
  Card,
  CardBody,
  CardFlush,
  CardHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@citeladder/ui";
import { shortDate } from "@/lib/settings";
import { RunwayDialog, RunwayMenu, ServiceKeyDialog, ServiceKeyMenu, type RunwayValues } from "./admin-actions";

const SERVICE: Readonly<Record<ServiceKey, { readonly name: string; readonly use: string; readonly help: string }>> = {
  searchapi: {
    name: "SearchApi",
    use: "Competitor ads that run in India",
    help: "From your SearchApi account. It is a paid service, and Meta's terms restrict automated collection of its ads.",
  },
};

export function ServiceKeys({ setOn }: Readonly<{ setOn: ReadonlyMap<string, Date> }>) {
  return (
    <Card aria-labelledby="keys-title">
      <CardHeader titleId="keys-title" title="Service keys" meta="Used for every client" />
      <CardFlush>
        <Table minWidth={560}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead identity>Service</TableHead>
              <TableHead>Used for</TableHead>
              <TableHead>Key</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {SERVICE_KEYS.map((service) => {
              const { name, use, help } = SERVICE[service];
              const at = setOn.get(SERVICE_KEY_SECRET[service]);
              return (
                <TableRow key={service}>
                  <TableCell identity>{name}</TableCell>
                  <TableCell className="whitespace-nowrap">{use}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {at === undefined ? (
                      <Absence reason="not_set" />
                    ) : (
                      <Badge tone="positive">Set on {shortDate(at, DEFAULT_TIMEZONE)}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="w-0 py-0 whitespace-nowrap">
                    <span className="flex items-center justify-end gap-2">
                      <ServiceKeyDialog service={service} name={name} help={help} stored={at !== undefined} />
                      {at === undefined ? null : <ServiceKeyMenu service={service} name={name} />}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardFlush>
    </Card>
  );
}

const START: RunwayValues = {
  model: "gen4.5",
  seconds: 5,
  rupees_per_video: 60,
  videos_per_month: 20,
  rupees_per_month: 1_200,
};

type RunwayConfig = Extract<MediaGeneratorConfig, { kind: "runway" }>;

function valuesOf(config: RunwayConfig): RunwayValues {
  return {
    model: config.model,
    seconds: config.seconds,
    rupees_per_video: Math.max(1, Math.ceil(paiseToRupees(config.cost_per_generation_paise))),
    videos_per_month: config.monthly_count_cap,
    rupees_per_month: Math.floor(paiseToRupees(config.monthly_paise_cap)),
  };
}

function statusText(config: MediaGeneratorConfig): string {
  switch (config.kind) {
    case "none":
      return "Off. With your own Runway account, marketers can make short vertical videos on an ad draft, from words or from a product photo. Each video costs money and needs a person to accept it.";
    case "runway":
      return `On with ${config.model}: ${config.seconds}-second videos, up to ${config.monthly_count_cap} and ${formatInr(config.monthly_paise_cap)} for each client in a month.`;
    case "api":
    case "mcp":
      return `Another generator (${config.model}) makes visuals on ad drafts now. Setting up Runway replaces it.`;
    default: {
      const unreachable: never = config;
      return unreachable;
    }
  }
}

export function AiVideos({ config }: Readonly<{ config: MediaGeneratorConfig }>) {
  const runway = config.kind === "runway" ? config : null;
  return (
    <Card aria-labelledby="ai-videos-title">
      <CardHeader
        titleId="ai-videos-title"
        title="AI videos"
        meta="Runway"
        actions={
          <span className="flex items-center gap-2">
            <RunwayDialog stored={runway !== null} values={runway === null ? START : valuesOf(runway)} />
            {runway === null ? null : <RunwayMenu />}
          </span>
        }
      />
      <CardBody>
        <Text as="p" className="m-0 max-w-[720px] [text-wrap:pretty]">
          {statusText(config)}
        </Text>
      </CardBody>
    </Card>
  );
}
