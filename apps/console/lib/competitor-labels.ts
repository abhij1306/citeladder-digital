import type { CompetitorAdAngle, CompetitorAdFormat, CompetitorAdPlatform, CompetitorAdStatus } from "@citeladder/core";
import type { BadgeTone } from "@citeladder/ui";

export const ANGLE_LABELS: Readonly<Record<CompetitorAdAngle, string>> = {
  price: "Price",
  quality: "Quality",
  gifting: "Gifting",
  festival: "Festival",
  social_proof: "Social proof",
  problem_solution: "Problem and solution",
};

export const STATUS_VIEW: Readonly<Record<CompetitorAdStatus, { readonly word: string; readonly tone: BadgeTone }>> = {
  running: { word: "Running", tone: "positive" },
  stopped: { word: "Stopped", tone: "neutral" },
  unknown: { word: "Unknown", tone: "warning" },
};

export const PLATFORM_LABELS: Readonly<Record<CompetitorAdPlatform, string>> = {
  facebook: "Facebook",
  instagram: "Instagram",
  audience_network: "Audience Network",
  messenger: "Messenger",
  whatsapp: "WhatsApp",
  threads: "Threads",
  google: "Google",
  youtube: "YouTube",
  other: "Other",
};

export const FORMAT_LABELS: Readonly<Record<CompetitorAdFormat, string>> = {
  image: "Image",
  video: "Video",
  carousel: "Carousel",
  text: "Text",
};
