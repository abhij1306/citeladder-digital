import type { SalesChannel } from "@citeladder/core";
import { Button, Menu, MenuContent, MenuItem, MenuTrigger } from "@citeladder/ui";
import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import { channelName } from "@/lib/marketplaces";

type ChannelFilterProps = {
  readonly path: string;
  readonly current: SalesChannel;
  readonly channels: readonly SalesChannel[];
  readonly period?: string | undefined;
};

function hrefFor(path: string, query: { channel: SalesChannel; period?: string | undefined }): string {
  const params = new URLSearchParams();
  if (query.period !== undefined) params.set("period", query.period);
  if (query.channel !== "shopify") params.set("channel", query.channel);
  const search = params.toString();
  return search === "" ? path : `${path}?${search}`;
}

export function ChannelFilter({ path, current, channels, period }: Readonly<ChannelFilterProps>) {
  const options: readonly SalesChannel[] = channels.includes("shopify") ? channels : ["shopify", ...channels];
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button>
          {current === "shopify" ? "Channel" : `Channel: ${channelName(current)}`}
          <ChevronDown aria-hidden />
        </Button>
      </MenuTrigger>
      <MenuContent align="end">
        {options.map((channel) => (
          <MenuItem key={channel} asChild>
            <Link href={hrefFor(path, { channel, period })} aria-current={channel === current ? "page" : undefined}>
              <span className="absolute left-2 inline-flex size-4 items-center justify-center">
                {channel === current ? <Check aria-hidden /> : null}
              </span>
              {channelName(channel)}
            </Link>
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
