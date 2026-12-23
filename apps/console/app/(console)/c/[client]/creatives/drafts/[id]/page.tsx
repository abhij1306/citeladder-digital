import { randomUUID } from "node:crypto";
import { COPY_FIELD_NAMES, COPY_FIELDS, type CopyVariants } from "@citeladder/core";
import {
  adDraftById,
  creatorVisuals,
  draftChoices,
  generationUsage,
  mediaGeneratorConfig,
  startPictures,
  type AdAssetRow,
  type AdDraftDetail,
  type CreatorVisual,
  type DraftCampaign,
} from "@citeladder/db";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardFlush,
  CardHeader,
  PageFrame,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@citeladder/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import {
  DRAFT_STATUS_WORDS,
  draftMeta,
  draftTitle,
  generatorView,
  itemViews,
  type GeneratorView,
  rsaExport,
} from "@/lib/ad-drafts";
import { visualLabel } from "@/lib/ad-sheet";
import { requireClient } from "@/lib/clients";
import { rightsText } from "@/lib/creators";
import { database } from "@/lib/db";
import { screenMeta } from "@/lib/screen-meta";
import {
  AddAd,
  AssetDecision,
  Generate,
  RemoveAd,
  SendForApproval,
  WriteCopy,
  type VisualOption,
} from "./draft-actions";
import { ImportAds } from "./import-ads";
import { UploadCover, UploadVisual } from "./upload-visual";

export const metadata: Metadata = { title: "Ad draft" };

const ITEM_STATE = {
  draft: { tone: "neutral", word: "Not launched" },
  paused: { tone: "neutral", word: "Paused" },
  active: { tone: "positive", word: "Active" },
} as const;

type Scope = { readonly clientId: string; readonly draftId: string };

function CopyList({ copy }: Readonly<{ copy: CopyVariants }>) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-3">
      {COPY_FIELDS.map((field) => (
        <section key={field} aria-label={COPY_FIELD_NAMES[field]} className="flex min-w-0 flex-col gap-2">
          <Text as="h3" variant="subheading" className="m-0">
            {`${COPY_FIELD_NAMES[field]} (${copy[field].length})`}
          </Text>
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {copy[field].map((variant) => (
              <li key={variant.text} className="flex min-w-0 flex-col gap-1 border-l-2 border-border pl-3">
                <Text className="[overflow-wrap:anywhere] whitespace-pre-line">{variant.text}</Text>
                {variant.note === null ? null : (
                  <Text variant="caption" tone="secondary">
                    {variant.note}
                  </Text>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

function CopyBody({ draft }: Readonly<{ draft: AdDraftDetail }>) {
  switch (draft.copyState) {
    case "none":
      return (
        <Text tone="secondary">
          No copy yet. AI writes 3 to 5 variants each of primary text, headline and description.
        </Text>
      );
    case "writing":
      return (
        <Text as="p" role="status" className="m-0 flex items-center gap-2">
          <span aria-hidden className="size-2 animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
          {"The copy is being written. Reload the page in a minute."}
        </Text>
      );
    case "failed":
      return (
        <Text as="p" role="alert" className="m-0 text-negative">
          {draft.copyError ?? "Copy was not written."}
        </Text>
      );
    case "ready":
      return draft.copy === null ? null : <CopyList copy={draft.copy} />;
    default: {
      const unreachable: never = draft.copyState;
      return unreachable;
    }
  }
}

type TileProps = {
  readonly asset: AdAssetRow;
  readonly scope: Scope;
  readonly label: string;
  readonly from: CreatorVisual | undefined;
  readonly editable: boolean;
  readonly sent: boolean;
};

function VideoCover({ asset, scope, label, sent }: Omit<TileProps, "editable" | "from">) {
  if (sent && asset.hasCover) return null;
  return (
    <div className="flex flex-col gap-2">
      {asset.hasCover ? null : (
        <Text variant="caption" tone="secondary">
          Needs a cover image before it can launch
        </Text>
      )}
      <UploadCover scope={scope} assetId={asset.id} label={label} replace={asset.hasCover} />
    </div>
  );
}

function AssetTile({ asset, scope, label, from, editable, sent }: Readonly<TileProps>) {
  const src = `/api/c/${scope.clientId}/ad-drafts/${scope.draftId}/assets/${asset.id}`;
  const pending = asset.origin === "generated" && !asset.accepted && !asset.discarded;
  return (
    <li aria-label={label} className="flex min-w-0 flex-col gap-2 rounded-md bg-muted p-3">
      {asset.kind === "image" ? (
        <img src={src} alt={label} loading="lazy" decoding="async" className="aspect-square w-full object-cover" />
      ) : (
        <video
          src={src}
          controls
          muted
          preload="metadata"
          poster={asset.hasCover ? `${src}/cover` : undefined}
          className="aspect-square w-full object-cover"
          aria-label={label}
        />
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Text variant="label">{label}</Text>
        {asset.origin === "generated" ? <Badge tone="ai">AI-generated</Badge> : <Badge tone="neutral">Uploaded</Badge>}
      </div>
      {from === undefined ? null : (
        <Text variant="caption" tone="secondary" className="[overflow-wrap:anywhere]">
          {`From ${from.creator}. ${rightsText(from.rights)}`}
        </Text>
      )}
      {asset.origin === "generated" ? (
        <Text variant="caption" tone="secondary" className="[overflow-wrap:anywhere]" title={asset.prompt ?? undefined}>
          {asset.model}
        </Text>
      ) : null}
      {asset.fileName === null ? null : (
        <Text variant="caption" tone="secondary" className="truncate" title={asset.fileName}>
          {asset.fileName}
        </Text>
      )}
      {asset.kind === "video" && editable && !asset.discarded ? (
        <VideoCover asset={asset} scope={scope} label={label} sent={sent} />
      ) : null}
      {pending ? <AssetDecision scope={scope} assetId={asset.id} /> : null}
      {asset.discarded ? (
        <Text variant="caption" tone="secondary">
          Discarded
        </Text>
      ) : null}
      {asset.origin === "generated" && asset.accepted ? (
        <Text variant="caption" tone="secondary">
          Accepted
        </Text>
      ) : null}
    </li>
  );
}

function VisualProgress({ visual }: Readonly<{ visual: AdDraftDetail["visual"] }>) {
  switch (visual.kind) {
    case "idle":
      return null;
    case "making":
      return (
        <Text as="p" role="status" className="m-0 flex items-center gap-2">
          <span aria-hidden className="size-2 animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
          {"The visual is being made. A video can take several minutes. Reload the page to see it."}
        </Text>
      );
    case "failed":
      return (
        <Text as="p" role="alert" className="m-0 text-negative">
          {visual.reason}
        </Text>
      );
    default: {
      const unreachable: never = visual;
      return unreachable;
    }
  }
}

function VisualsCard({
  draft,
  scope,
  generator,
  creatorContent,
}: Readonly<{
  draft: AdDraftDetail;
  scope: Scope;
  generator: GeneratorView;
  creatorContent: ReadonlyMap<string, CreatorVisual>;
}>) {
  return (
    <Card aria-labelledby="draft-visuals">
      <CardHeader
        titleId="draft-visuals"
        title="Visuals"
        meta={generator.kind === "on" ? generator.usage : undefined}
        actions={<UploadVisual scope={scope} />}
      />
      <CardBody className="flex flex-col gap-4">
        {generator.kind === "on" ? (
          <Generate
            scope={scope}
            disabled={draft.visual.kind === "making" ? "A visual is being made for this draft." : generator.disabled}
            video={generator.video}
            pictures={startPictures(draft, creatorContent).map((asset) => ({
              id: asset.id,
              label: visualLabel(draft.assets, asset.id),
            }))}
          />
        ) : null}
        <VisualProgress visual={draft.visual} />
        {draft.assets.length === 0 ? (
          <Text tone="secondary">No visuals yet. Upload images or videos made by the designers.</Text>
        ) : (
          <ul className="m-0 grid list-none grid-cols-2 gap-4 p-0 sm:grid-cols-4 lg:grid-cols-6">
            {draft.assets.map((asset) => (
              <AssetTile
                key={asset.id}
                asset={asset}
                scope={scope}
                label={visualLabel(draft.assets, asset.id)}
                from={creatorContent.get(asset.id)}
                editable={draft.status === "draft"}
                sent={draft.launchActionId !== null}
              />
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function AdsCard({
  draft,
  scope,
  campaigns,
  defaultUrl,
}: Readonly<{ draft: AdDraftDetail; scope: Scope; campaigns: readonly DraftCampaign[]; defaultUrl: string }>) {
  const visuals: VisualOption[] = draft.assets
    .filter((asset) => asset.accepted && !asset.discarded)
    .map((asset) => ({ id: asset.id, label: visualLabel(draft.assets, asset.id) }));
  const items = itemViews(draft, campaigns);
  const removable = draft.status === "draft" && draft.launchActionId === null;
  const ready = draft.copy !== null && visuals.length > 0 && draft.status === "draft";
  return (
    <Card aria-labelledby="draft-ads">
      <CardHeader
        titleId="draft-ads"
        title={`Ads (${items.length})`}
        meta="Scores compare with this client's own past ads; 50 is usual. Low scores never block an ad"
      />
      <CardBody className="flex flex-col gap-3">
        {draft.status === "draft" ? (
          <div className="flex flex-wrap items-start gap-2">
            <ImportAds scope={scope} importId={randomUUID()} held={items.length} canReplace={removable} />
            {items.length > 0 ? <SendForApproval scope={scope} count={items.length} /> : null}
          </div>
        ) : null}
        {draft.launchActionId === null ? null : (
          <a
            href={`/c/${scope.clientId}/actions/${draft.launchActionId}`}
            className="self-start text-sm leading-5 font-medium text-foreground underline underline-offset-2"
          >
            Open the launch Action
          </a>
        )}
        {ready && draft.copy !== null ? (
          <AddAd scope={scope} copy={draft.copy} visuals={visuals} defaultUrl={defaultUrl} />
        ) : (
          <Text tone="secondary">
            {draft.status === "draft"
              ? "Upload visuals, then import an ad sheet, or write copy with AI and assemble them here."
              : `${DRAFT_STATUS_WORDS[draft.status]}: ads can no longer be added to this draft.`}
          </Text>
        )}
      </CardBody>
      {items.length === 0 ? null : (
        <CardFlush>
          <Table minWidth={1040} label="Ads in this draft">
            <TableHeader>
              <tr>
                <TableHead identity>Headline</TableHead>
                <TableHead>Ad set</TableHead>
                <TableHead>Visual</TableHead>
                <TableHead>Score</TableHead>
                <TableHead>Critique</TableHead>
                <TableHead>Status</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell identity>
                    <span className="block truncate" title={item.url}>
                      {item.headline}
                    </span>
                  </TableCell>
                  <TableCell title={`${item.campaign} · ${item.adSet}`}>
                    <span className="flex max-w-48 min-w-0 flex-col">
                      <span className="truncate">{item.adSet}</span>
                      <Text variant="caption" tone="secondary" className="truncate">
                        {item.campaign}
                      </Text>
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{visualLabel(draft.assets, item.assetId)}</TableCell>
                  <TableCell className="min-w-52">
                    <span className="flex flex-col">
                      <span>{item.score}</span>
                      <Text variant="caption" tone="secondary" className="whitespace-normal">
                        {item.basis}
                      </Text>
                    </span>
                  </TableCell>
                  <TableCell className="min-w-40">{item.critique ?? "No notes"}</TableCell>
                  <TableCell title={item.metaAdId === null ? undefined : `Meta ad ${item.metaAdId}`}>
                    <span className="flex items-center gap-2">
                      <Badge tone={ITEM_STATE[item.state].tone}>{ITEM_STATE[item.state].word}</Badge>
                      {removable ? <RemoveAd scope={scope} itemId={item.id} headline={item.headline} /> : null}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardFlush>
      )}
    </Card>
  );
}

export default async function AdDraftPage({ params }: Readonly<PageProps<"/c/[client]/creatives/drafts/[id]">>) {
  const { client: slug, id } = await params;
  const client = await requireClient(slug);
  const parsed = z.uuid().safeParse(id);
  const db = database();
  const draft = parsed.success ? await adDraftById(db, { clientId: client.id, draftId: parsed.data }) : null;
  if (draft === null) notFound();
  const [config, usage, choices, creatorContent] = await Promise.all([
    mediaGeneratorConfig(db),
    generationUsage(db, { clientId: client.id, at: new Date() }),
    draftChoices(db, client.id),
    creatorVisuals(db, { clientId: client.id, draftId: draft.id }),
  ]);
  const scope = { clientId: client.id, draftId: draft.id };
  const product = choices.products.find((row) => row.id === draft.brief.product_id);
  const campaign = choices.campaigns.find((row) => row.ref === draft.campaignRef);
  const exportable = rsaExport(draft)?.kind === "ok";
  return (
    <PageFrame
      width="reading"
      header={
        <PageHeader
          title={draftTitle(draft)}
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Creatives", href: `/c/${client.id}/creatives` },
          ]}
          meta={screenMeta(client.id, DRAFT_STATUS_WORDS[draft.status])}
          actions={
            exportable ? (
              <Button asChild>
                <a href={`/api/c/${client.id}/ad-drafts/${draft.id}/rsa`} download>
                  Export Google RSA CSV
                </a>
              </Button>
            ) : undefined
          }
        />
      }
    >
      <Card aria-labelledby="draft-brief">
        <CardHeader titleId="draft-brief" title="Brief" meta={draftMeta(draft)} />
        <CardBody className="flex flex-col gap-2">
          <Text as="p" className="m-0 [text-wrap:pretty] whitespace-pre-line">
            {draft.brief.text}
          </Text>
          <Text variant="caption" tone="secondary">
            {`${campaign?.name ?? draft.campaignRef} · ${product?.title ?? "No single product"}`}
          </Text>
          {draft.briefActionId === null ? null : (
            <a
              href={`/c/${client.id}/actions/${draft.briefActionId}`}
              className="text-sm leading-5 font-medium text-foreground underline underline-offset-2"
            >
              Open the creative brief Action
            </a>
          )}
        </CardBody>
      </Card>
      <Card aria-labelledby="draft-copy">
        <CardHeader
          titleId="draft-copy"
          title="Copy"
          actions={<WriteCopy scope={scope} again={draft.copy !== null} />}
        />
        <CardBody>
          <CopyBody draft={draft} />
        </CardBody>
      </Card>
      <VisualsCard
        draft={draft}
        scope={scope}
        generator={generatorView(config, usage)}
        creatorContent={creatorContent}
      />
      <AdsCard draft={draft} scope={scope} campaigns={choices.campaigns} defaultUrl={product?.url ?? ""} />
    </PageFrame>
  );
}
