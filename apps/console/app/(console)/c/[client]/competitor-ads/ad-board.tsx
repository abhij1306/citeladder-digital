"use client";

import { COMPETITOR_AD_ANGLES, COMPETITOR_AD_FORMATS, COMPETITOR_AD_STATUSES } from "@citeladder/core";
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  EmptyState,
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  Text,
  Value,
} from "@citeladder/ui";
import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { AdView } from "@/lib/competitor-ads";
import { ANGLE_LABELS, FORMAT_LABELS, PLATFORM_LABELS, STATUS_VIEW } from "@/lib/competitor-labels";
import { failureText, sendJson } from "@/lib/send-json";

type Option = { readonly value: string; readonly label: string };
type Filters = {
  readonly competitor: string;
  readonly status: string;
  readonly angle: string;
  readonly format: string;
};

const ALL = "all";
const CHECKED = { running: "Checked today: still running.", stopped: "Checked today: stopped." } as const;
const NO_FILTERS: Filters = { competitor: ALL, status: ALL, angle: ALL, format: ALL };

function Filter(props: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly Option[];
  readonly onChange: (value: string) => void;
}) {
  const chosen = props.options.find((option) => option.value === props.value);
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="secondary" className="max-w-full min-w-0">
          <span className="truncate">{chosen === undefined ? props.label : `${props.label}: ${chosen.label}`}</span>
          <ChevronDown aria-hidden />
        </Button>
      </MenuTrigger>
      <MenuContent align="start">
        <MenuRadioGroup value={props.value} onValueChange={props.onChange}>
          <MenuRadioItem value={ALL}>All</MenuRadioItem>
          {props.options.map((option) => (
            <MenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

function kindOf(ad: AdView): string {
  return ad.format === null
    ? PLATFORM_LABELS[ad.platform]
    : `${PLATFORM_LABELS[ad.platform]} · ${FORMAT_LABELS[ad.format]}`;
}

function Marks({ ad }: Readonly<{ ad: AdView }>) {
  return (
    <div className="flex min-w-0 flex-wrap gap-1">
      <Badge tone={STATUS_VIEW[ad.status].tone}>{STATUS_VIEW[ad.status].word}</Badge>
      {ad.longRunner ? <Badge tone="info">Long runner</Badge> : null}
      {ad.recheckDue ? <Badge tone="warning">Re-check due</Badge> : null}
    </div>
  );
}

function Angles({ ad }: Readonly<{ ad: AdView }>) {
  return (
    <Text as="p" variant="caption" tone="secondary" className="m-0 truncate">
      {ad.tagged ? ad.angles.map((angle) => ANGLE_LABELS[angle]).join(", ") : "Not tagged yet"}
    </Text>
  );
}

function AssetMedia({
  asset,
  competitor,
  className,
  preview,
}: Readonly<{ asset: NonNullable<AdView["asset"]>; competitor: string; className: string; preview: boolean }>) {
  return asset.kind === "video" ? (
    <video
      src={asset.src}
      muted
      controls={!preview}
      preload="metadata"
      aria-label={`Ad from ${competitor}`}
      className={`bg-muted object-cover ${className}`}
    />
  ) : (
    <img
      src={asset.src}
      alt={`Ad from ${competitor}`}
      loading={preview ? "lazy" : "eager"}
      className={`bg-muted object-cover ${className}`}
    />
  );
}

function Asset({ ad, className, preview }: Readonly<{ ad: AdView; className: string; preview: boolean }>) {
  return ad.asset === null ? (
    <div className={`flex items-center justify-center bg-muted ${className}`}>
      <Text variant="caption" tone="secondary">
        No asset saved
      </Text>
    </div>
  ) : (
    <AssetMedia asset={ad.asset} competitor={ad.competitor} className={className} preview={preview} />
  );
}

function AdCard({ ad, onOpen }: Readonly<{ ad: AdView; onOpen: () => void }>) {
  return (
    <Card className="overflow-hidden">
      <button type="button" onClick={onOpen} className="flex w-full min-w-0 flex-col text-left">
        <Asset ad={ad} preview className="pointer-events-none aspect-video w-full" />
        <div className="flex min-w-0 flex-col gap-2 p-4">
          <div className="flex min-w-0 items-baseline justify-between gap-2">
            <Text as="h3" variant="heading" className="m-0 min-w-0 truncate">
              {ad.competitor}
            </Text>
            <Text variant="body" className="shrink-0 tabular-nums">
              <Value value={ad.days} />
            </Text>
          </div>
          <Text as="p" variant="caption" tone="secondary" className="m-0 truncate">
            {kindOf(ad)}
          </Text>
          <Angles ad={ad} />
          <Marks ad={ad} />
        </div>
      </button>
    </Card>
  );
}

function Row({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t py-2 first:border-t-0">
      <Text as="dt" tone="secondary">
        {label}
      </Text>
      <dd className="m-0 min-w-0 text-right text-sm leading-5 break-words">{children}</dd>
    </div>
  );
}

function Recheck({ ad, clientId }: Readonly<{ ad: AdView; clientId: string }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const record = async (status: "running" | "stopped") => {
    setBusy(true);
    const sent = await sendJson({
      url: `/api/c/${clientId}/competitor-ads/${ad.id}/checks`,
      method: "POST",
      body: { status },
    });
    setBusy(false);
    setNotice(sent.kind === "ok" ? CHECKED[status] : failureText(sent));
    if (sent.kind === "ok") router.refresh();
  };
  return (
    <div className="flex flex-col gap-2">
      <Text as="h3" variant="subheading" className="m-0">
        Re-check
      </Text>
      <div className="flex gap-2">
        <Button disabled={busy} onClick={() => record("running")}>
          Still running
        </Button>
        <Button disabled={busy} onClick={() => record("stopped")}>
          Stopped
        </Button>
      </div>
      {notice === null ? null : (
        <Text as="p" role="status" className="m-0">
          {notice}
        </Text>
      )}
    </div>
  );
}

function AdDetail({ ad, clientId }: Readonly<{ ad: AdView; clientId: string }>) {
  return (
    <div className="flex flex-col gap-4">
      <Asset ad={ad} preview={false} className="max-h-80 w-full rounded-md object-contain" />
      <Marks ad={ad} />
      {ad.copyText === null ? null : (
        <Text as="p" variant="prose" className="m-0">
          {ad.copyText}
        </Text>
      )}
      <dl className="m-0 flex flex-col">
        <Row label="Days running">
          <Value value={ad.days} />
        </Row>
        <Row label="Started">
          <Value value={ad.started} />
        </Row>
        <Row label="First seen">{ad.firstSeen}</Row>
        <Row label="Last seen running">
          <Value value={ad.lastSeen} />
        </Row>
        <Row label="Where">{kindOf(ad)}</Row>
        <Row label="Angles">
          {ad.tagged ? ad.angles.map((angle) => ANGLE_LABELS[angle]).join(", ") : "Not tagged yet"}
        </Row>
        <Row label="Offer">{ad.offer ?? "None stated"}</Row>
        <Row label="Hook">{ad.hook ?? "None stated"}</Row>
      </dl>
      <div className="flex flex-wrap gap-4">
        {ad.adUrl === null ? null : (
          <a
            href={ad.adUrl}
            target="_blank"
            rel="noreferrer"
            className="text-sm leading-5 font-medium underline underline-offset-2"
          >
            Open in the ad library
          </a>
        )}
        {ad.landingUrl === null ? null : (
          <a
            href={ad.landingUrl}
            target="_blank"
            rel="noreferrer"
            className="text-sm leading-5 font-medium underline underline-offset-2"
          >
            Open the landing page
          </a>
        )}
      </div>
      <Recheck ad={ad} clientId={clientId} />
      <div className="flex flex-col gap-2">
        <Text as="h3" variant="subheading" className="m-0">
          Check history
        </Text>
        <ol className="m-0 flex list-none flex-col p-0">
          {ad.checks.map((check) => (
            <li key={check.key} className="flex justify-between gap-3 border-t py-2 text-sm leading-5 first:border-t-0">
              <span>{check.when}</span>
              <span className="text-muted-foreground">{STATUS_VIEW[check.status].word}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function matches(ad: AdView, filters: Filters, due: boolean): boolean {
  return (
    (!due || ad.recheckDue) &&
    (filters.competitor === ALL || ad.competitorId === filters.competitor) &&
    (filters.status === ALL || ad.status === filters.status) &&
    (filters.angle === ALL || new Set<string>(ad.angles).has(filters.angle)) &&
    (filters.format === ALL || ad.format === filters.format)
  );
}

export function AdBoard(props: {
  readonly clientId: string;
  readonly ads: readonly AdView[];
  readonly competitors: readonly { readonly id: string; readonly name: string }[];
  readonly recheckDue: number;
}) {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [due, setDue] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const shown = props.ads.filter((ad) => matches(ad, filters, due));
  const open = props.ads.find((ad) => ad.id === openId);
  const set = (key: keyof Filters) => (value: string) => setFilters({ ...filters, [key]: value });
  return (
    <section aria-label="Competitor ads" className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Filter
          label="Competitor"
          value={filters.competitor}
          options={props.competitors.map((competitor) => ({ value: competitor.id, label: competitor.name }))}
          onChange={set("competitor")}
        />
        <Filter
          label="Status"
          value={filters.status}
          options={COMPETITOR_AD_STATUSES.map((status) => ({ value: status, label: STATUS_VIEW[status].word }))}
          onChange={set("status")}
        />
        <Filter
          label="Angle"
          value={filters.angle}
          options={COMPETITOR_AD_ANGLES.map((angle) => ({ value: angle, label: ANGLE_LABELS[angle] }))}
          onChange={set("angle")}
        />
        <Filter
          label="Format"
          value={filters.format}
          options={COMPETITOR_AD_FORMATS.map((format) => ({ value: format, label: FORMAT_LABELS[format] }))}
          onChange={set("format")}
        />
        <Button aria-pressed={due} onClick={() => setDue(!due)} className="ml-auto aria-pressed:bg-muted">
          Re-check due ({props.recheckDue})
        </Button>
      </div>
      {shown.length === 0 ? (
        <Card>
          <EmptyState
            title="No ads match these filters"
            action={
              <Button
                onClick={() => {
                  setFilters(NO_FILTERS);
                  setDue(false);
                }}
              >
                Clear filters
              </Button>
            }
          >
            {props.ads.length} ads are in the library for this client.
          </EmptyState>
        </Card>
      ) : (
        <ul
          aria-label="Ads"
          className="m-0 grid min-w-0 list-none grid-cols-1 gap-4 p-0 min-[640px]:grid-cols-2 xl:grid-cols-4"
        >
          {shown.map((ad) => (
            <li key={ad.id} className="min-w-0">
              <AdCard ad={ad} onOpen={() => setOpenId(ad.id)} />
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={open !== undefined}
        onOpenChange={(next) => {
          if (!next) setOpenId(null);
        }}
      >
        {open === undefined ? null : (
          <DialogContent side="end" title={open.competitor} key={open.id}>
            <AdDetail ad={open} clientId={props.clientId} />
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
