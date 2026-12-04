create function c_template.v_channel_summary(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (
  channel text,
  spend_paise bigint,
  impressions bigint,
  reach bigint,
  sent bigint,
  clicks bigint,
  orders bigint,
  revenue_paise bigint,
  claimed_orders double precision,
  claimed_revenue_paise bigint
)
language sql stable
as $$
  with channels(channel, ad_platform, has_spend, sort) as (
    values ('meta_ads', 'meta', true, 1), ('google_ads', 'google', true, 2), ('whatsapp', null, true, 3),
      ('email', null, false, 4), ('social', null, false, 5)
  ),
  ads as (
    select platform, sum(spend_paise)::bigint as spend, sum(impressions)::bigint as impressions,
      sum(reach)::bigint as reach, sum(clicks)::bigint as clicks, sum(platform_orders) as claimed,
      sum(platform_revenue_paise)::bigint as claimed_revenue
    from c_template.ad_daily
    where date >= p_from and date < p_to
    group by platform
  ),
  messages as (
    select channel, sum(cost_paise)::bigint as spend, sum(sent)::bigint as sent, sum(clicked)::bigint as clicks,
      sum(orders)::double precision as claimed, sum(revenue_paise)::bigint as claimed_revenue
    from c_template.messaging_daily
    where date >= p_from and date < p_to
    group by channel
  ),
  social as (
    select 'social'::text as channel, sum(reach)::bigint as reach, sum(clicks)::bigint as clicks
    from c_template.social_posts
    where published_at >= (p_from::timestamp at time zone p_tz)
      and published_at < (p_to::timestamp at time zone p_tz)
    having count(*) > 0
  ),
  matched as (
    select a.channel, count(*)::bigint as orders, sum(p.total_paise)::bigint as revenue
    from c_template.period_orders(p_from, p_to, p_tz) p
    join c_template.order_attribution a on a.order_id = p.order_id
    where a.method in ('coupon', 'utm')
    group by a.channel
  )
  select c.channel,
    case when c.has_spend then coalesce(ads.spend, messages.spend) end,
    ads.impressions,
    coalesce(ads.reach, social.reach),
    messages.sent,
    coalesce(ads.clicks, messages.clicks, social.clicks),
    coalesce(matched.orders, 0),
    coalesce(matched.revenue, 0),
    coalesce(ads.claimed, messages.claimed),
    coalesce(ads.claimed_revenue, messages.claimed_revenue)
  from channels c
  left join ads on ads.platform = c.ad_platform
  left join messages on messages.channel = c.channel
  left join social on social.channel = c.channel
  left join matched on matched.channel = c.channel
  order by c.sort
$$
