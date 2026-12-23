import type { DirectAuth, DirectSource } from "@citeladder/core";

export type SourceField = {
  readonly name: "clientId" | "clientSecret" | "token" | "managerId" | "pageId" | "key" | "refreshToken";
  readonly label: string;
  readonly kind: "text" | "secret" | "file_text";
  readonly help?: string;
  readonly invalid: string;
};

export type SignIn = {
  readonly auth: DirectAuth;
  readonly label: string;
  readonly fields: readonly SourceField[];
  readonly steps: readonly string[];
  readonly guide: { readonly label: string; readonly href: string };
};

export type SourceForm = {
  readonly name: string;
  readonly account: { readonly label: string; readonly help: string; readonly invalid: string };
  readonly signIns: readonly [SignIn, ...SignIn[]];
};

const SHOPIFY_SCOPES = "read_orders, read_all_orders, read_products, read_customers and read_inventory";
const MANAGER: SourceField = {
  name: "managerId",
  label: "Manager account ID (optional)",
  kind: "text",
  help: "Only when access goes through a manager account",
  invalid: "Enter the ten digits of the manager account, or leave it empty.",
};

export const SOURCE_FORMS: Readonly<Record<DirectSource, SourceForm>> = {
  shopify: {
    name: "Shopify",
    account: {
      label: "Shop domain",
      help: "For example yourstore.myshopify.com",
      invalid: "Enter the store's myshopify.com address.",
    },
    signIns: [
      {
        auth: "app",
        label: "App credentials",
        fields: [
          { name: "clientId", label: "Client ID", kind: "text", invalid: "Enter the app's client ID." },
          {
            name: "clientSecret",
            label: "Client secret",
            kind: "secret",
            invalid: "Enter the app's client secret, without spaces.",
          },
        ],
        steps: [
          "In the client's own Shopify organization, open the Dev Dashboard and create an app.",
          `Give it ${SHOPIFY_SCOPES}, request protected customer data (email and phone), then release it.`,
          "Install the app on the store and copy the client ID and secret from its settings.",
        ],
        guide: { label: "Shopify Dev Dashboard guide", href: "https://shopify.dev/docs/apps/build/dev-dashboard" },
      },
      {
        auth: "token",
        label: "Admin API token",
        fields: [
          {
            name: "token",
            label: "Admin API access token",
            kind: "secret",
            help: "From a custom app made in the store admin before 2026",
            invalid: "Enter the Admin API access token, without spaces.",
          },
        ],
        steps: [
          "In the store admin, open the custom app the store already has.",
          `Check that it has ${SHOPIFY_SCOPES}, then copy its Admin API access token.`,
        ],
        guide: {
          label: "Shopify access tokens",
          href: "https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens",
        },
      },
    ],
  },
  facebook_marketing: {
    name: "Meta Ads",
    account: {
      label: "Ad account ID",
      help: "For example act_1234567890",
      invalid: "Enter the ad account ID, for example act_1234567890.",
    },
    signIns: [
      {
        auth: "token",
        label: "System user token",
        fields: [
          {
            name: "token",
            label: "System user token",
            kind: "secret",
            help: "Choose a token that never expires",
            invalid: "Enter the system user token, without spaces.",
          },
          {
            name: "pageId",
            label: "Facebook page ID (optional)",
            kind: "text",
            help: "New ads launched from here run as this page",
            invalid: "Enter the page ID as digits, or leave it empty.",
          },
        ],
        steps: [
          "In Meta Business settings, give your business partner access to the client's ad account and page.",
          "Under System users, assign that ad account and page to a system user.",
          "Generate a token for your app with ads_read and ads_management.",
        ],
        guide: {
          label: "Meta system user guide",
          href: "https://developers.facebook.com/docs/business-management-apis/system-users",
        },
      },
    ],
  },
  google_ads: {
    name: "Google Ads",
    account: {
      label: "Customer ID",
      help: "Ten digits, for example 123-456-7890",
      invalid: "Enter the ten digits of the customer ID.",
    },
    signIns: [
      {
        auth: "service_account",
        label: "Service account",
        fields: [
          {
            name: "key",
            label: "Service account key (JSON)",
            kind: "file_text",
            invalid: "Paste the whole JSON key file of the service account.",
          },
          MANAGER,
        ],
        steps: [
          "In a Google Cloud project that has Google Ads API access, create a service account and a JSON key.",
          "In Google Ads, under Access and security, add the service account's email as a user with read access.",
          "Open the key file and paste all of its text here.",
        ],
        guide: {
          label: "Google Ads service account guide",
          href: "https://developers.google.com/google-ads/api/docs/oauth/service-accounts",
        },
      },
      {
        auth: "oauth",
        label: "OAuth client",
        fields: [
          { name: "clientId", label: "Client ID", kind: "text", invalid: "Enter the OAuth client ID." },
          {
            name: "clientSecret",
            label: "Client secret",
            kind: "secret",
            invalid: "Enter the OAuth client secret, without spaces.",
          },
          {
            name: "refreshToken",
            label: "Refresh token",
            kind: "secret",
            invalid: "Enter the refresh token, without spaces.",
          },
          MANAGER,
        ],
        steps: [
          "In a Google Cloud project that has Google Ads API access, create an OAuth client.",
          "Sign in as a user who can open the client's Google Ads account and create a refresh token.",
        ],
        guide: {
          label: "Google Ads OAuth guide",
          href: "https://developers.google.com/google-ads/api/docs/oauth/overview",
        },
      },
    ],
  },
};

export function sourcesPath(clientId: string): string {
  return `/api/c/${clientId}/sources`;
}
