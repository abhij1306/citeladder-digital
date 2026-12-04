import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

export const COMPETITOR_AS_OF = "2026-11-30";

type Angle = "price" | "quality" | "gifting" | "festival" | "social_proof" | "problem_solution";
type Status = "running" | "stopped" | "unknown";

export type DemoCompetitor = {
  readonly id: string;
  readonly name: string;
  readonly fbPageId: string | null;
  readonly igHandle: string | null;
  readonly website: string;
  readonly source: "citeladder" | "manual";
};

export type DemoCompetitorAd = {
  readonly id: string;
  readonly competitorId: string;
  readonly adUrl: string;
  readonly platform: "facebook" | "instagram";
  readonly format: "image" | "video" | "carousel";
  readonly firstSeen: string;
  readonly startDate: string;
  readonly lastSeenActive: string;
  readonly status: Status;
  readonly copyText: string;
  readonly landingUrl: string;
  readonly tags: {
    readonly angles: readonly Angle[];
    readonly offer: string | null;
    readonly product_category: string;
    readonly hook: string;
  };
  readonly color: number;
};

export type DemoCompetitorAdCheck = {
  readonly id: string;
  readonly adId: string;
  readonly checkedAt: string;
  readonly status: Status;
};

export type DemoCompetitorData = {
  readonly competitors: readonly DemoCompetitor[];
  readonly ads: readonly DemoCompetitorAd[];
  readonly checks: readonly DemoCompetitorAdCheck[];
};

function demoUuid(label: string): string {
  const hex = createHash("sha256").update(`demo-competitors:${label}`).digest("hex");
  const variant = ((Number.parseInt(hex.charAt(16), 16) % 4) + 8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const COMPETITORS = [
  {
    key: "r",
    name: "Rival Linen Co",
    fbPageId: "300000000001",
    igHandle: "rivallinen",
    source: "citeladder",
    color: 0xb5485d,
  },
  {
    key: "n",
    name: "Little Nest Store",
    fbPageId: "300000000003",
    igHandle: "littlenest.store",
    source: "citeladder",
    color: 0x4f8a8b,
  },
  {
    key: "c",
    name: "Cosy Weave",
    fbPageId: "300000000002",
    igHandle: "cosyweave",
    source: "citeladder",
    color: 0x7a6bb0,
  },
  { key: "s", name: "Softloom Home", fbPageId: null, igHandle: "softloomhome", source: "manual", color: 0xc98a2b },
] as const;

type CompetitorKey = (typeof COMPETITORS)[number]["key"];

type AdSpec = readonly [
  competitor: CompetitorKey,
  start: string,
  lastSeen: string,
  status: Status,
  angles: readonly Angle[],
  format: DemoCompetitorAd["format"],
  platform: DemoCompetitorAd["platform"],
  offer: string | null,
  category: string,
  hook: string,
  copy: string,
];

const ADS: readonly AdSpec[] = [
  [
    "r",
    "2026-09-20",
    "2026-11-27",
    "running",
    ["social_proof", "quality"],
    "image",
    "facebook",
    null,
    "bed cover sets",
    "Rated 4.8 by 12,000 homes",
    "Rated 4.8 by 12,000 homes: percale bed cover sets that stay crisp wash after wash.",
  ],
  [
    "r",
    "2026-10-12",
    "2026-11-27",
    "running",
    ["price"],
    "carousel",
    "instagram",
    "Buy 2 get 1 free",
    "bed cover sets",
    "Three sets for the price of two",
    "Three bed cover sets for the price of two, while stocks last.",
  ],
  [
    "r",
    "2026-11-16",
    "2026-11-27",
    "running",
    ["price"],
    "image",
    "facebook",
    "Flat 30% off quilts",
    "quilts",
    "Winter quilts, flat 30% off",
    "Winter quilts at flat 30% off: light, warm and machine washable.",
  ],
  [
    "r",
    "2026-11-18",
    "2026-11-27",
    "running",
    ["price"],
    "video",
    "instagram",
    "Flat 30% off quilts",
    "quilts",
    "Your winter quilt for less",
    "Your next winter quilt costs 30% less this fortnight.",
  ],
  [
    "r",
    "2026-11-20",
    "2026-11-28",
    "running",
    ["price"],
    "image",
    "facebook",
    "Flat 30% off quilts",
    "quilts",
    "Quilts that cost less than a dinner out",
    "A double quilt for less than a dinner out, with 30% off.",
  ],
  [
    "r",
    "2026-11-23",
    "2026-11-28",
    "running",
    ["price"],
    "video",
    "instagram",
    "Flat 30% off quilts",
    "quilts",
    "Thirty percent off, three days left",
    "Thirty percent off every quilt, only three days left.",
  ],
  [
    "r",
    "2026-11-26",
    "2026-11-28",
    "running",
    ["price"],
    "image",
    "facebook",
    "Flat 30% off quilts",
    "quilts",
    "Warm nights, lighter bill",
    "Warm nights and a lighter bill: every quilt is 30% off.",
  ],
  [
    "r",
    "2026-08-05",
    "2026-08-24",
    "stopped",
    ["festival"],
    "video",
    "instagram",
    "Rakhi combo pack",
    "cushion covers",
    "A Rakhi gift for the home",
    "A Rakhi combo of four cushion covers for your sibling's new home.",
  ],
  [
    "r",
    "2026-09-01",
    "2026-09-12",
    "stopped",
    ["gifting"],
    "image",
    "facebook",
    null,
    "cushion covers",
    "Gift a cosier sofa",
    "Gift a cosier sofa with hand-block cushion covers.",
  ],
  [
    "r",
    "2026-10-01",
    "2026-10-09",
    "stopped",
    ["quality"],
    "image",
    "facebook",
    null,
    "table linen",
    "Linen that lasts years",
    "Table linen woven to last years, not seasons.",
  ],
  [
    "r",
    "2026-11-09",
    "2026-11-27",
    "running",
    ["quality"],
    "image",
    "instagram",
    null,
    "cushion covers",
    "Thread count you can feel",
    "Cushion covers with a thread count you can feel.",
  ],
  [
    "r",
    "2026-11-03",
    "2026-11-27",
    "running",
    ["problem_solution"],
    "video",
    "instagram",
    null,
    "bedsheets",
    "Sheets that never slip off",
    "Fitted bedsheets with deep pockets that never slip off the mattress.",
  ],
  [
    "r",
    "2026-10-25",
    "2026-11-27",
    "running",
    ["festival"],
    "carousel",
    "facebook",
    "Diwali edit 20% off",
    "cushion covers",
    "The Diwali edit",
    "The Diwali edit: jewel-tone cushion covers at 20% off.",
  ],
  [
    "r",
    "2026-11-10",
    "2026-11-12",
    "running",
    ["price"],
    "image",
    "facebook",
    "Free shipping",
    "towels",
    "Free shipping on towels",
    "Free shipping on every towel set this month.",
  ],
  [
    "n",
    "2026-10-02",
    "2026-11-28",
    "running",
    ["social_proof", "gifting"],
    "image",
    "instagram",
    null,
    "baby gift sets",
    "Loved by 5,000 new parents",
    "Loved by 5,000 new parents: the softest first gift set.",
  ],
  [
    "n",
    "2026-10-20",
    "2026-11-28",
    "running",
    ["gifting"],
    "carousel",
    "instagram",
    "Free gift wrap",
    "baby gift sets",
    "Ready to gift, wrapped free",
    "Baby gift sets arrive ready to give, wrapped for free.",
  ],
  [
    "n",
    "2026-08-15",
    "2026-09-05",
    "stopped",
    ["price"],
    "image",
    "facebook",
    "15% off first order",
    "baby gift sets",
    "Fifteen percent off your first order",
    "Take 15% off your first baby gift set.",
  ],
  [
    "n",
    "2026-09-10",
    "2026-09-30",
    "stopped",
    ["quality"],
    "image",
    "facebook",
    null,
    "baby gift sets",
    "Organic cotton only",
    "Only organic cotton touches your baby's skin.",
  ],
  [
    "n",
    "2026-10-05",
    "2026-10-15",
    "stopped",
    ["problem_solution"],
    "video",
    "instagram",
    null,
    "baby gift sets",
    "No more scratchy seams",
    "No more scratchy seams: flat-stitched baby wraps.",
  ],
  [
    "n",
    "2026-10-25",
    "2026-11-08",
    "stopped",
    ["price"],
    "image",
    "facebook",
    "Bundle of 3 at 999",
    "baby gift sets",
    "Three wraps for 999",
    "Three muslin wraps for 999 rupees.",
  ],
  [
    "n",
    "2026-11-12",
    "2026-11-28",
    "running",
    ["quality"],
    "video",
    "instagram",
    null,
    "baby gift sets",
    "Washed soft before it ships",
    "Every wrap is washed soft before it ships.",
  ],
  [
    "n",
    "2026-11-18",
    "2026-11-28",
    "running",
    ["festival"],
    "image",
    "instagram",
    "Christmas stocking set",
    "baby gift sets",
    "Baby's first Christmas",
    "A stocking set for baby's first Christmas.",
  ],
  [
    "n",
    "2026-11-22",
    "2026-11-28",
    "running",
    ["price"],
    "image",
    "facebook",
    "Free rattle above 1,499",
    "baby gift sets",
    "A free rattle with bigger sets",
    "Get a free rattle with any set above 1,499 rupees.",
  ],
  [
    "n",
    "2026-11-08",
    "2026-11-10",
    "running",
    ["gifting"],
    "image",
    "instagram",
    null,
    "baby gift sets",
    "Name it, gift it",
    "Personalised name blankets for newborns.",
  ],
  [
    "c",
    "2026-10-18",
    "2026-11-28",
    "running",
    ["social_proof", "problem_solution"],
    "video",
    "facebook",
    null,
    "blankets",
    "Why 9,000 homes switched",
    "Why 9,000 homes switched to an AC blanket that never feels heavy.",
  ],
  [
    "c",
    "2026-11-24",
    "2026-11-28",
    "running",
    ["festival", "gifting"],
    "image",
    "instagram",
    "Free Christmas gift tag",
    "blankets",
    "A blanket under the tree",
    "Put a blanket under the tree this Christmas, gift tag included.",
  ],
  [
    "c",
    "2026-10-28",
    "2026-11-28",
    "running",
    ["quality"],
    "image",
    "facebook",
    null,
    "blankets",
    "Double-woven for winter",
    "Double-woven blankets built for long winters.",
  ],
  [
    "c",
    "2026-08-01",
    "2026-08-20",
    "stopped",
    ["price"],
    "image",
    "facebook",
    "Monsoon sale 25% off",
    "blankets",
    "Monsoon sale",
    "Monsoon sale: a quarter off light blankets.",
  ],
  [
    "c",
    "2026-08-25",
    "2026-09-15",
    "stopped",
    ["quality"],
    "video",
    "instagram",
    null,
    "blankets",
    "Feel the weave",
    "Feel the weave before you buy, with free returns.",
  ],
  [
    "c",
    "2026-09-20",
    "2026-10-05",
    "stopped",
    ["problem_solution"],
    "image",
    "facebook",
    null,
    "blankets",
    "Too hot under a quilt?",
    "Too hot under a quilt? Try a breathable AC blanket.",
  ],
  [
    "c",
    "2026-10-01",
    "2026-10-14",
    "stopped",
    ["price"],
    "image",
    "facebook",
    "Two for 1,999",
    "blankets",
    "Two blankets, one price",
    "Two AC blankets for 1,999 rupees.",
  ],
  [
    "c",
    "2026-10-10",
    "2026-10-20",
    "stopped",
    ["social_proof"],
    "image",
    "instagram",
    null,
    "blankets",
    "Four point seven stars",
    "Four point seven stars from verified buyers.",
  ],
  [
    "c",
    "2026-11-14",
    "2026-11-28",
    "running",
    ["price"],
    "carousel",
    "facebook",
    "Winter sale 20% off",
    "blankets",
    "Winter sale is on",
    "The winter sale is on: 20% off fleece blankets.",
  ],
  [
    "c",
    "2026-11-19",
    "2026-11-28",
    "running",
    ["problem_solution"],
    "video",
    "instagram",
    null,
    "blankets",
    "Cold feet at night?",
    "Cold feet at night? A weighted throw for the foot of the bed.",
  ],
  [
    "s",
    "2026-10-05",
    "2026-11-27",
    "running",
    ["price"],
    "image",
    "instagram",
    "Bedsheets from 499",
    "bedsheets",
    "Bedsheets from 499",
    "Cotton bedsheets from 499 rupees, every day.",
  ],
  [
    "s",
    "2026-08-20",
    "2026-09-10",
    "stopped",
    ["quality"],
    "image",
    "instagram",
    null,
    "bedsheets",
    "Hand-loomed in Panipat",
    "Hand-loomed bedsheets with a soft sateen finish.",
  ],
  [
    "s",
    "2026-09-15",
    "2026-10-01",
    "stopped",
    ["festival"],
    "video",
    "instagram",
    "Navratri prints",
    "bedsheets",
    "Prints for Navratri",
    "Nine prints for nine nights of Navratri.",
  ],
  [
    "s",
    "2026-10-20",
    "2026-11-05",
    "unknown",
    ["gifting"],
    "image",
    "instagram",
    null,
    "bedsheets",
    "A housewarming gift that gets used",
    "A housewarming gift they will use every night.",
  ],
  [
    "s",
    "2026-11-15",
    "2026-11-27",
    "running",
    ["quality"],
    "video",
    "instagram",
    null,
    "bedsheets",
    "See the sateen shine",
    "See the sateen shine in morning light.",
  ],
  [
    "s",
    "2026-11-21",
    "2026-11-27",
    "running",
    ["problem_solution"],
    "image",
    "instagram",
    null,
    "bedsheets",
    "Sheets that stay cool",
    "Bedsheets that stay cool through a warm night.",
  ],
];

const CAPTURE_DELAY_DAYS = 2;
const STOP_CHECK_DELAY_DAYS = 7;
const LAST_CHECK_DAY = "2026-11-28";
const UNKNOWN_CHECK_DAY = "2026-11-27";
const CHECK_TIME = "T05:30:00.000Z";

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function minDay(left: string, right: string): string {
  return left < right ? left : right;
}

function slug(text: string): string {
  return text.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");
}

function adChecks(ad: DemoCompetitorAd, index: number): DemoCompetitorAdCheck[] {
  const check = (day: string, status: Status, step: number): DemoCompetitorAdCheck => ({
    id: demoUuid(`check:${index}:${step}`),
    adId: ad.id,
    checkedAt: `${day}${CHECK_TIME}`,
    status,
  });
  const seen = [check(ad.firstSeen, "running", 0)];
  if (ad.lastSeenActive > ad.firstSeen) seen.push(check(ad.lastSeenActive, "running", 1));
  if (ad.status === "stopped")
    seen.push(check(minDay(addDays(ad.lastSeenActive, STOP_CHECK_DELAY_DAYS), LAST_CHECK_DAY), "stopped", 2));
  if (ad.status === "unknown") seen.push(check(UNKNOWN_CHECK_DAY, "unknown", 2));
  return seen;
}

export function demoCompetitorData(): DemoCompetitorData {
  const competitors = COMPETITORS.map((competitor) => ({
    id: demoUuid(`competitor:${competitor.key}`),
    name: competitor.name,
    fbPageId: competitor.fbPageId,
    igHandle: competitor.igHandle,
    website: `https://${slug(competitor.name).replaceAll("-", "")}.example`,
    source: competitor.source,
  }));
  const byKey = new Map(
    COMPETITORS.map((competitor, index) => [competitor.key, { competitor, row: competitors[index] }]),
  );
  const ads = ADS.map((spec, index): DemoCompetitorAd => {
    const [key, start, lastSeen, status, angles, format, platform, offer, category, hook, copy] = spec;
    const owner = byKey.get(key);
    if (owner?.row === undefined) throw new Error(`unknown demo competitor ${key}`);
    return {
      id: demoUuid(`ad:${index}`),
      competitorId: owner.row.id,
      adUrl: `https://www.facebook.com/ads/library/?id=${790_000_000_001 + index}`,
      platform,
      format,
      firstSeen: minDay(addDays(start, CAPTURE_DELAY_DAYS), lastSeen),
      startDate: start,
      lastSeenActive: lastSeen,
      status,
      copyText: copy,
      landingUrl: `${owner.row.website}/collections/${slug(category)}`,
      tags: { angles, offer, product_category: category, hook },
      color: owner.competitor.color,
    };
  });
  return { competitors, ads, checks: ads.flatMap(adChecks) };
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

export function solidPng(rgb: number, size = 64): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x += 1) row.set([(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff], 1 + x * 3);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: size }, () => row)));
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", header),
      pngChunk("IDAT", pixels),
      pngChunk("IEND", Buffer.alloc(0)),
    ]),
  );
}
