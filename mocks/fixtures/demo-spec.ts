export const DEMO_SEED = 20_261_130;
export const DEMO_MONTHS = [
  "2025-11",
  "2025-12",
  "2026-01",
  "2026-02",
  "2026-03",
  "2026-04",
  "2026-05",
  "2026-06",
  "2026-07",
  "2026-08",
  "2026-09",
  "2026-10",
  "2026-11",
] as const;
export const MONTH_FACTORS = [0.52, 0.55, 0.5, 0.53, 0.58, 0.6, 0.64, 0.62, 0.66, 0.7, 0.74, 405 / 478, 1] as const;
export const FATIGUE_START = "2026-10-13";
export const RETURNS_WINDOW = { from: "2026-09-02", to: "2026-12-01" } as const;

export const ACCOUNTS = {
  shopifyShop: "demo-home-textiles.myshopify.com",
  googleAdsCustomerId: "1234567890",
  metaAdAccountId: "100000000001",
  whatsappBusinessAccountId: "200000000001",
  whatsappPhoneNumberId: "200000000002",
  whatsappDisplayPhoneNumber: "+91 90000 00000",
  ga4PropertyId: "300000001",
  citeladderProjectId: "demo_home_textiles",
} as const;

export type ProductSpec = {
  readonly title: string;
  readonly handle: string;
  readonly type: string;
  readonly mrp: number;
  readonly cost: number;
  readonly stock: number;
  readonly weight: number;
  readonly returnRate: number;
};

const bedCovers = "Bed cover sets";
const p = (spec: ProductSpec) => spec;

export const PRODUCTS: readonly ProductSpec[] = [
  p({
    title: "Zig Zag Wreath Green knitted king bed cover set (6 pcs)",
    handle: "zig-zag-wreath-green-king",
    type: bedCovers,
    mrp: 12_999,
    cost: 4_202.23,
    stock: 42,
    weight: 14,
    returnRate: 0.04,
  }),
  p({
    title: "Waseme Nutmeg and Rosy Brown king bed cover set (6 pcs)",
    handle: "waseme-nutmeg-rosy-brown-king",
    type: bedCovers,
    mrp: 12_999,
    cost: 3_789.76,
    stock: 35,
    weight: 11,
    returnRate: 0.03,
  }),
  p({
    title: "Zig Zag Kelp Brown knitted king bed cover set (6 pcs)",
    handle: "zig-zag-kelp-brown-king",
    type: bedCovers,
    mrp: 12_999,
    cost: 4_806.29,
    stock: 28,
    weight: 9,
    returnRate: 0.05,
  }),
  p({
    title: "Baby blanket and soft toy gift set",
    handle: "baby-blanket-soft-toy-gift-set",
    type: "Baby gift sets",
    mrp: 2_499,
    cost: 1_075.23,
    stock: 210,
    weight: 86,
    returnRate: 0.02,
  }),
  p({
    title: "Cushion cover set of 5",
    handle: "cushion-cover-set-of-5",
    type: "Cushion covers",
    mrp: 1_999,
    cost: 746.55,
    stock: 160,
    weight: 74,
    returnRate: 0.03,
  }),
  p({
    title: "Cecilia Ivory embroidered king bed cover set (4 pcs)",
    handle: "cecilia-ivory-embroidered-king",
    type: bedCovers,
    mrp: 11_999,
    cost: 4_544.73,
    stock: 19,
    weight: 6,
    returnRate: 0.06,
  }),
  p({
    title: "Knitted cotton AC blanket, double",
    handle: "knitted-cotton-ac-blanket-double",
    type: "AC blankets",
    mrp: 1_799,
    cost: 898.02,
    stock: 340,
    weight: 52,
    returnRate: 0.07,
  }),
  p({
    title: "Pathway Monument Grey king bed cover set (3 pcs)",
    handle: "pathway-monument-grey-king",
    type: bedCovers,
    mrp: 10_999,
    cost: 5_945.87,
    stock: 24,
    weight: 3,
    returnRate: 0.12,
  }),
  p({
    title: "ZOLA Natural Melange knitted king bed cover set (6 pcs)",
    handle: "zola-natural-melange-king",
    type: bedCovers,
    mrp: 12_999,
    cost: 7_569.97,
    stock: 3,
    weight: 2,
    returnRate: 0.18,
  }),
];

export const COUPONS = {
  COMEBACK10: { rupees: 100, type: "fixed_amount" },
  FREESHIP: { rupees: 0, type: "shipping" },
} as const;
export type CouponCode = keyof typeof COUPONS;

export type Landing = {
  readonly query: string | null;
  readonly referrer: string | null;
  readonly codes: readonly CouponCode[];
};

export type BucketSpec = {
  readonly key: string;
  readonly orders: number;
  readonly rupees: number;
  readonly landing: Landing;
};

const utm = (query: string, referrer: string | null): Landing => ({ query, referrer, codes: [] });
const via = (referrer: string | null): Landing => ({ query: null, referrer, codes: [] });
const ABANDONED_CHECKOUT_UTM = "utm_campaign=abandoned_checkout&utm_content=whatsapp_reminder";
const FACEBOOK = "https://l.facebook.com/";
const GOOGLE = "https://www.google.com/";

export const NOVEMBER_BUCKETS: readonly BucketSpec[] = [
  {
    key: "meta_ac",
    orders: 41,
    rupees: 96_000,
    landing: utm("utm_source=facebook&utm_medium=paid_social&utm_campaign=ac_blankets_summer_prospecting", FACEBOOK),
  },
  {
    key: "meta_diwali",
    orders: 55,
    rupees: 114_000,
    landing: utm("utm_source=instagram&utm_medium=paid_social&utm_campaign=diwali_gifting", "https://l.instagram.com/"),
  },
  {
    key: "google_shopping",
    orders: 44,
    rupees: 110_000,
    landing: utm("utm_source=google&utm_medium=cpc&utm_campaign=shopping_knitted_bed_cover_sets", GOOGLE),
  },
  {
    key: "google_search",
    orders: 17,
    rupees: 30_000,
    landing: utm("utm_source=google&utm_medium=cpc&utm_campaign=search_brand_bed_covers", GOOGLE),
  },
  {
    key: "whatsapp_checkout",
    orders: 28,
    rupees: 64_000,
    landing: { query: ABANDONED_CHECKOUT_UTM, referrer: null, codes: ["COMEBACK10"] },
  },
  {
    key: "whatsapp_multi_code",
    orders: 3,
    rupees: 7_000,
    landing: { query: ABANDONED_CHECKOUT_UTM, referrer: null, codes: ["FREESHIP", "COMEBACK10"] },
  },
  {
    key: "email_welcome",
    orders: 14,
    rupees: 29_000,
    landing: utm("utm_source=listmonk&utm_medium=email&utm_campaign=welcome_series", null),
  },
  {
    key: "email_weekend",
    orders: 8,
    rupees: 19_000,
    landing: utm("utm_source=listmonk&utm_medium=email&utm_campaign=weekend_sale_reminder", null),
  },
  {
    key: "social_reels",
    orders: 4,
    rupees: 9_000,
    landing: utm(
      "utm_source=instagram&utm_medium=social&utm_campaign=cushion_styling_reels",
      "https://www.instagram.com/",
    ),
  },
  {
    key: "meta_unmapped",
    orders: 35,
    rupees: 85_000,
    landing: utm("utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.name}}", FACEBOOK),
  },
  { key: "google_unmapped", orders: 20, rupees: 47_000, landing: utm("utm_source=google&utm_medium=cpc", GOOGLE) },
  { key: "direct", orders: 41, rupees: 100_000, landing: via(null) },
  { key: "organic", orders: 52, rupees: 130_000, landing: via(GOOGLE) },
  { key: "referral", orders: 31, rupees: 96_000, landing: via("https://homedecor-ideas.example/") },
  { key: "ai_chatgpt", orders: 6, rupees: 16_000, landing: via("https://chatgpt.com/") },
  { key: "ai_perplexity", orders: 3, rupees: 8_000, landing: via("https://www.perplexity.ai/") },
];

export type CreativeCurve = { readonly start: number; readonly end: number };
export type AdSpec = {
  readonly id: string;
  readonly name: string;
  readonly spend: number;
  readonly clicks: number;
  readonly ctr: CreativeCurve;
  readonly creativeId: string;
  readonly objectType: "PHOTO" | "VIDEO" | "SHARE";
};
export type CampaignSpec = {
  readonly id: string;
  readonly groupId: string;
  readonly name: string;
  readonly kind: string;
  readonly utmCampaign: string;
  readonly claims: { readonly orders: number; readonly rupees: number };
  readonly lostBudgetShare: number;
  readonly ended: boolean;
  readonly ads: readonly AdSpec[];
};

const flat = (ctr: number): CreativeCurve => ({ start: ctr, end: ctr });

export const META_REACH_NOVEMBER = 410_000;
export const META_CAMPAIGNS: readonly CampaignSpec[] = [
  {
    id: "120000001001",
    groupId: "120000002001",
    name: "AC blankets, summer prospecting",
    kind: "OUTCOME_SALES",
    utmCampaign: "ac_blankets_summer_prospecting",
    claims: { orders: 72, rupees: 130_000 },
    lostBudgetShare: 0,
    ended: false,
    ads: [
      {
        id: "120000003001",
        name: "AC blanket, sleep in the cold",
        spend: 14_500,
        clicks: 1_300,
        ctr: { start: 0.019, end: 0.015 },
        creativeId: "120000004001",
        objectType: "VIDEO",
      },
      {
        id: "120000003002",
        name: "Bed cover flat lay, 6 colours",
        spend: 8_200,
        clicks: 700,
        ctr: { start: 0.014, end: 0.017 },
        creativeId: "120000004002",
        objectType: "SHARE",
      },
      {
        id: "120000003003",
        name: "AC blanket static",
        spend: 15_300,
        clicks: 1_400,
        ctr: flat(0.01),
        creativeId: "120000004003",
        objectType: "PHOTO",
      },
    ],
  },
  {
    id: "120000001002",
    groupId: "120000002002",
    name: "Diwali gifting",
    kind: "OUTCOME_SALES",
    utmCampaign: "diwali_gifting",
    claims: { orders: 96, rupees: 160_000 },
    lostBudgetShare: 0,
    ended: true,
    ads: [
      {
        id: "120000003004",
        name: "Gifting reel v2",
        spend: 27_000,
        clicks: 1_800,
        ctr: { start: 0.022, end: 0.013 },
        creativeId: "120000004004",
        objectType: "VIDEO",
      },
      {
        id: "120000003005",
        name: "Diwali gift guide static",
        spend: 13_000,
        clicks: 1_000,
        ctr: flat(0.009),
        creativeId: "120000004005",
        objectType: "PHOTO",
      },
    ],
  },
];

export type PastAdSpec = {
  readonly campaignId: string;
  readonly name: string;
  readonly body: string;
  readonly objectType: AdSpec["objectType"];
  readonly months: readonly [first: string, last: string];
  readonly pull: number;
};

const AC_BLANKETS = "120000001001";
const GIFTING = "120000001002";
export const PAST_ADS_END = "2026-09";
export const META_PAST_ADS: readonly PastAdSpec[] = [
  {
    campaignId: AC_BLANKETS,
    name: "Hot nights reel",
    body: "Tired of waking up hot? AC blankets that breathe. Flat 20% off this week.",
    objectType: "VIDEO",
    months: ["2025-11", "2026-01"],
    pull: 2.2,
  },
  {
    campaignId: AC_BLANKETS,
    name: "Cotton close-up",
    body: "Premium 300 GSM cotton, handmade in Jaipur.",
    objectType: "PHOTO",
    months: ["2025-11", "2026-02"],
    pull: 0.8,
  },
  {
    campaignId: AC_BLANKETS,
    name: "Six colours carousel",
    body: "AC blankets from ₹999. Free delivery across India.",
    objectType: "SHARE",
    months: ["2025-11", "2026-03"],
    pull: 1,
  },
  {
    campaignId: AC_BLANKETS,
    name: "Family unboxing reel",
    body: "Loved by 12,000 families. Free delivery across India.",
    objectType: "VIDEO",
    months: ["2026-02", "2026-04"],
    pull: 1.8,
  },
  {
    campaignId: AC_BLANKETS,
    name: "Price card",
    body: "AC blankets from ₹999. ₹200 off your first order.",
    objectType: "PHOTO",
    months: ["2026-03", "2026-05"],
    pull: 0.7,
  },
  {
    campaignId: AC_BLANKETS,
    name: "Bedroom makeover reel",
    body: "No more bulky quilts in May. Flat 15% off.",
    objectType: "VIDEO",
    months: ["2026-05", "2026-08"],
    pull: 2.3,
  },
  {
    campaignId: AC_BLANKETS,
    name: "Wash care carousel",
    body: "Pure cotton that stays soft wash after wash.",
    objectType: "SHARE",
    months: ["2026-04", "2026-08"],
    pull: 0.9,
  },
  {
    campaignId: AC_BLANKETS,
    name: "Room shot",
    body: "Premium quilts for every bed. Flat 20% off.",
    objectType: "PHOTO",
    months: ["2026-06", "2026-08"],
    pull: 1.1,
  },
  {
    campaignId: GIFTING,
    name: "Wedding hamper reel",
    body: "Gift hampers for the newlyweds. Flat 10% off.",
    objectType: "VIDEO",
    months: ["2025-11", "2026-02"],
    pull: 2,
  },
  {
    campaignId: GIFTING,
    name: "New Year gift card",
    body: "New Year gifts from ₹799.",
    objectType: "PHOTO",
    months: ["2025-11", "2026-01"],
    pull: 0.9,
  },
  {
    campaignId: GIFTING,
    name: "Housewarming carousel",
    body: "A gift for the new home. Free delivery across India.",
    objectType: "SHARE",
    months: ["2026-01", "2026-04"],
    pull: 1,
  },
  {
    campaignId: GIFTING,
    name: "Newborn gift reel",
    body: "Soft gift sets for newborns. Flat 15% off.",
    objectType: "VIDEO",
    months: ["2026-03", "2026-06"],
    pull: 2.1,
  },
  {
    campaignId: GIFTING,
    name: "Gift box static",
    body: "Premium gift boxes, ready to give.",
    objectType: "PHOTO",
    months: ["2026-02", "2026-06"],
    pull: 0.7,
  },
  {
    campaignId: GIFTING,
    name: "Rakhi hamper reel",
    body: "Rakhi gift hampers, packed and delivered. Free delivery across India.",
    objectType: "VIDEO",
    months: ["2026-07", "2026-08"],
    pull: 1.7,
  },
  {
    campaignId: GIFTING,
    name: "Rakhi price card",
    body: "Rakhi gifts from ₹499.",
    objectType: "PHOTO",
    months: ["2026-07", "2026-08"],
    pull: 0.8,
  },
];

export const META_RETARGETING = {
  campaign: { id: "120000001003", groupId: "120000002003", name: "ZOLA king set, retargeting" },
  dailyBudgetPaise: 20_000,
  ad: { id: "120000003007", name: "Gifting reel v2, retargeting", creativeId: "120000004004" },
} as const;

export const GOOGLE_CAMPAIGNS: readonly CampaignSpec[] = [
  {
    id: "5000001001",
    groupId: "5200001001",
    name: "Shopping: knitted bed cover sets",
    kind: "SHOPPING",
    utmCampaign: "shopping_knitted_bed_cover_sets",
    claims: { orders: 58, rupees: 145_000 },
    lostBudgetShare: 0.24,
    ended: false,
    ads: [
      {
        id: "5100001001",
        name: "Bed cover sets product group",
        spend: 29_000,
        clicks: 2_200,
        ctr: flat(0.012),
        creativeId: "5100001001",
        objectType: "PHOTO",
      },
    ],
  },
  {
    id: "5000001002",
    groupId: "5200001002",
    name: "Search: brand and bed covers",
    kind: "SEARCH",
    utmCampaign: "search_brand_bed_covers",
    claims: { orders: 20, rupees: 45_000 },
    lostBudgetShare: 0.05,
    ended: false,
    ads: [
      {
        id: "5100001002",
        name: "Brand and bed covers RSA",
        spend: 2_200,
        clicks: 500,
        ctr: flat(0.05),
        creativeId: "5100001002",
        objectType: "PHOTO",
      },
    ],
  },
  {
    id: "5000001003",
    groupId: "5200001003",
    name: "YouTube: gifting",
    kind: "VIDEO",
    utmCampaign: "youtube_gifting",
    claims: { orders: 4, rupees: 10_000 },
    lostBudgetShare: 0,
    ended: false,
    ads: [
      {
        id: "5100001003",
        name: "Gifting reel v2",
        spend: 4_000,
        clicks: 150,
        ctr: { start: 0.022, end: 0.013 },
        creativeId: "5100001003",
        objectType: "VIDEO",
      },
      {
        id: "5100001004",
        name: "Newborn gift box unboxing",
        spend: 6_800,
        clicks: 250,
        ctr: { start: 0.011, end: 0.012 },
        creativeId: "5100001004",
        objectType: "VIDEO",
      },
    ],
  },
];

export const SEARCH_TERMS = ["king size bed cover set", "knitted bed cover", "bed cover set online"] as const;

export const CONTACTS = {
  total: 18_420,
  novemberNew: 1_300,
  novemberOptedIn: 1_240,
  email: 12_900,
  whatsapp: 6_100,
  novemberWhatsapp: 600,
} as const;
export const CITIES = [
  "Pune",
  "Bengaluru",
  "Delhi",
  "Mumbai",
  "Hyderabad",
  "Chennai",
  "Kolkata",
  "Ahmedabad",
  "Jaipur",
  "Lucknow",
] as const;

export const TOPICS: readonly { readonly topic: string; readonly rate: number; readonly competitor: string }[] = [
  { topic: "bed cover sets", rate: 0.5, competitor: "Rival Linen Co" },
  { topic: "cushion covers", rate: 0.25, competitor: "Rival Linen Co" },
  { topic: "baby gift sets", rate: 0.25, competitor: "Little Nest Store" },
  { topic: "blankets", rate: 0.1, competitor: "Cosy Weave" },
  { topic: "bedsheets", rate: 0, competitor: "Cosy Weave" },
  { topic: "quilts", rate: 0, competitor: "Rival Linen Co" },
  { topic: "curtains", rate: 0, competitor: "Window Works" },
  { topic: "towels", rate: 0, competitor: "Bath Basics" },
  { topic: "table linen", rate: 0, competitor: "Rival Linen Co" },
];
export const CITELADDER_WEEKS = [
  "2026-10-19",
  "2026-10-26",
  "2026-11-02",
  "2026-11-09",
  "2026-11-16",
  "2026-11-23",
] as const;

export type DemoCampaign = {
  readonly platform: "meta" | "google" | "whatsapp" | "email" | "social";
  readonly campaignId: string;
  readonly name: string;
  readonly status: string;
  readonly utmCampaign: string | null;
  readonly couponCode: string | null;
  readonly audience: string | null;
  readonly scheduledAt: string | null;
};

export const ENGINE_CAMPAIGNS: readonly DemoCampaign[] = [
  {
    platform: "whatsapp",
    campaignId: "wa_abandoned_checkout",
    name: "Abandoned checkout: WhatsApp",
    status: "live",
    utmCampaign: null,
    couponCode: "COMEBACK10",
    audience: "Checkout started, no order",
    scheduledAt: null,
  },
  {
    platform: "whatsapp",
    campaignId: "wa_winter_throws",
    name: "Winter throws, repeat buyers",
    status: "scheduled",
    utmCampaign: "winter_throws_repeat",
    couponCode: null,
    audience: "Repeat buyers, opted in",
    scheduledAt: "2026-12-02T11:00:00+05:30",
  },
  {
    platform: "email",
    campaignId: "email_welcome_series",
    name: "Welcome series",
    status: "live",
    utmCampaign: "welcome_series",
    couponCode: null,
    audience: "New subscribers",
    scheduledAt: null,
  },
  {
    platform: "email",
    campaignId: "email_weekend_sale",
    name: "Weekend sale reminder",
    status: "live",
    utmCampaign: "weekend_sale_reminder",
    couponCode: null,
    audience: "Email opted in",
    scheduledAt: "2026-12-05T10:00:00+05:30",
  },
  {
    platform: "email",
    campaignId: "email_baby_gift_launch",
    name: "Baby gift sets launch",
    status: "scheduled",
    utmCampaign: "baby_gift_sets_launch",
    couponCode: null,
    audience: "Baby product buyers",
    scheduledAt: "2026-12-01T10:00:00+05:30",
  },
  {
    platform: "social",
    campaignId: "social_cushion_reels",
    name: "Cushion cover styling reels",
    status: "live",
    utmCampaign: "cushion_styling_reels",
    couponCode: null,
    audience: "Instagram, Pinterest",
    scheduledAt: null,
  },
];

export type DemoSegment = {
  readonly segmentId: string;
  readonly name: string;
  readonly size: number;
  readonly emailReachable: number;
  readonly waReachable: number;
  readonly adAudienceRef: string | null;
  readonly flows: readonly string[];
};

export type DemoFlowStep = { readonly stepRef: string; readonly entered: number; readonly completed: number };
export type DemoFlowSpec = {
  readonly flowRef: string;
  readonly workflowId: string;
  readonly name: string;
  readonly template: "abandoned_checkout" | "welcome_series";
  readonly params: Readonly<Record<string, string | number>>;
  readonly november: readonly DemoFlowStep[];
};

export const FLOWS: readonly DemoFlowSpec[] = [
  {
    flowRef: "abandoned_checkout:checkout_no_order_7d",
    workflowId: "demoAbandonedCheckout",
    name: "Abandoned checkout",
    template: "abandoned_checkout",
    params: {
      remind_after_seconds: 3_600,
      offer_after_seconds: 86_400,
      exit_after_seconds: 604_800,
      offer_code: "CART5",
      discount_percent: 5,
    },
    november: [
      { stepRef: "Checkout started", entered: 412, completed: 412 },
      { stepRef: "WhatsApp reminder", entered: 388, completed: 388 },
      { stepRef: "Still abandoned after reminder?", entered: 388, completed: 347 },
      { stepRef: "Email offer", entered: 301, completed: 301 },
      { stepRef: "Add to retargeting audience", entered: 284, completed: 284 },
      { stepRef: "Wait before exit", entered: 284, completed: 284 },
    ],
  },
  {
    flowRef: "welcome_series:new_subscribers",
    workflowId: "demoWelcomeSeries",
    name: "Welcome series",
    template: "welcome_series",
    params: { welcome_after_seconds: 300, offer_after_seconds: 259_200, offer_code: "WELCOME10", discount_percent: 10 },
    november: [
      { stepRef: "Customer signed up", entered: 1_300, completed: 1_300 },
      { stepRef: "Welcome email", entered: 1_240, completed: 1_240 },
      { stepRef: "First order offer", entered: 1_100, completed: 1_100 },
    ],
  },
];

export const SEGMENTS: readonly DemoSegment[] = [
  {
    segmentId: "checkout_no_order_7d",
    name: "Checkout started, no order (7 days)",
    size: 412,
    emailReachable: 301,
    waReachable: 388,
    adAudienceRef: "Meta retargeting",
    flows: ["Abandoned checkout"],
  },
  {
    segmentId: "baby_buyers",
    name: "Baby product buyers",
    size: 2_960,
    emailReachable: 2_240,
    waReachable: 1_180,
    adAudienceRef: null,
    flows: [],
  },
  {
    segmentId: "repeat_buyers",
    name: "Repeat buyers",
    size: 1_380,
    emailReachable: 1_120,
    waReachable: 890,
    adAudienceRef: "Meta lookalike seed",
    flows: ["Winter throws campaign"],
  },
  {
    segmentId: "bed_cover_6_12m",
    name: "Bought a bed cover set, 6–12 months ago",
    size: 640,
    emailReachable: 520,
    waReachable: 310,
    adAudienceRef: null,
    flows: [],
  },
  {
    segmentId: "high_returns",
    name: "High return rate (2+ returns)",
    size: 96,
    emailReachable: 80,
    waReachable: 41,
    adAudienceRef: "Excluded from ads",
    flows: [],
  },
  {
    segmentId: "new_subscribers",
    name: "New subscribers, no order",
    size: 3_400,
    emailReachable: 3_400,
    waReachable: 0,
    adAudienceRef: null,
    flows: ["Welcome series"],
  },
  {
    segmentId: "lapsed_12m",
    name: "Lapsed, 12+ months",
    size: 4_100,
    emailReachable: 2_900,
    waReachable: 700,
    adAudienceRef: null,
    flows: [],
  },
];

export const SOCIAL_NOVEMBER = { reach: 62_000, clicks: 840 } as const;
export const SOCIAL_POST_WEEKDAYS: readonly number[] = [1, 3, 5];
export const SOCIAL_POST_MINUTES = 19 * 60;
export const SOCIAL_REELS = { title: "Reel: cushion cover styling", campaignRef: "social_cushion_reels" } as const;
export const UPCOMING_SOCIAL_POSTS: readonly {
  readonly postId: string;
  readonly title: string;
  readonly scheduledAt: string;
}[] = [{ postId: "ig_20261203_carousel", title: "Carousel: bed cover sets", scheduledAt: "2026-12-03T19:00:00+05:30" }];

export type MessagingSpec = {
  readonly channel: "whatsapp" | "email";
  readonly campaignRef: string;
  readonly sent: number;
  readonly delivered: number;
  readonly opened: number;
  readonly clicked: number;
  readonly orders: number;
  readonly rupees: number;
  readonly costRupees: number;
};

export const NOVEMBER_MESSAGING: readonly MessagingSpec[] = [
  {
    channel: "whatsapp",
    campaignRef: "wa_abandoned_checkout",
    sent: 5_200,
    delivered: 5_060,
    opened: 4_150,
    clicked: 1_900,
    orders: 31,
    rupees: 71_000,
    costRupees: 6_400,
  },
  {
    channel: "email",
    campaignRef: "email_welcome_series",
    sent: 6_400,
    delivered: 6_270,
    opened: 2_880,
    clicked: 600,
    orders: 15,
    rupees: 31_000,
    costRupees: 0,
  },
  {
    channel: "email",
    campaignRef: "email_weekend_sale",
    sent: 12_000,
    delivered: 11_760,
    opened: 4_320,
    clicked: 450,
    orders: 9,
    rupees: 21_000,
    costRupees: 0,
  },
];
