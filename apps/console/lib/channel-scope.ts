import type { SalesChannel } from "@citeladder/core";
import { channelMix, salesChannels, type ChannelMix, type Database, type InsightQuery } from "@citeladder/db";
import { isMarketplace } from "./marketplaces";

export type ChannelScope = { readonly channels: readonly SalesChannel[]; readonly row: ChannelMix | undefined };

export async function channelScope(
  db: Database,
  { channel, ...query }: InsightQuery & { readonly channel: SalesChannel },
): Promise<ChannelScope> {
  if (!isMarketplace(channel)) return { channels: await salesChannels(db, query), row: undefined };
  const mix = await channelMix(db, query);
  return { channels: mix.map((row) => row.channel), row: mix.find((row) => row.channel === channel) };
}
