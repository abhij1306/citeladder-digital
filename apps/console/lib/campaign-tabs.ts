export const CHANNEL_TABS = ["ads", "email", "whatsapp", "social"] as const;
export type ChannelTab = (typeof CHANNEL_TABS)[number];

export const TAB_LABELS: Readonly<Record<ChannelTab, string>> = {
  ads: "Ads",
  email: "Email",
  whatsapp: "WhatsApp",
  social: "Social",
};

export const TAB_NOUNS: Readonly<Record<ChannelTab, string>> = {
  ads: "ad",
  email: "email",
  whatsapp: "WhatsApp",
  social: "social",
};
