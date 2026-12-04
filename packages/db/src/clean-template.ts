import { CLEAN_TEMPLATE_SCHEMA, cleanTables } from "./clean-schema.ts";

export const {
  orders,
  orderLines,
  products,
  campaigns,
  adDaily,
  creatives,
  creativeDaily,
  orderAttribution,
  contacts,
  segments,
  messagingDaily,
  flowStepsDaily,
  flows,
  socialPosts,
  feedIssues,
  visibilityWeekly,
  aiReferralsDaily,
} = cleanTables(CLEAN_TEMPLATE_SCHEMA);
