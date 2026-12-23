create function c_template.v_lead_channels(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (
  kind text,
  source text,
  spend_paise bigint,
  clicks bigint,
  claimed_leads double precision,
  leads bigint,
  qualified bigint,
  customers bigint,
  valued_customers bigint,
  revenue_paise bigint
)
language sql stable
as $$
  with channels(channel, ad_platform, sort) as (
    values ('meta_ads', 'meta', 1), ('google_ads', 'google', 2), ('whatsapp', null, 3), ('email', null, 4),
      ('social', null, 5)
  ),
  ads as (
    select platform, sum(spend_paise)::bigint as spend, sum(clicks)::bigint as clicks,
      case when bool_and(claimed_leads is not null) then sum(claimed_leads) end as claimed
    from c_template.lead_ad_claims(p_from, p_to)
    group by platform
  ),
  messages as (
    select channel, sum(cost_paise)::bigint as spend, sum(clicked)::bigint as clicks
    from c_template.messaging_daily
    where date >= p_from and date < p_to
    group by channel
  ),
  grouped as (
    select case when channel is null then 'unmatched' else 'channel' end as kind, coalesce(channel, origin) as source,
      count(*)::bigint as leads,
      count(*) filter (where qualified)::bigint as qualified,
      count(*) filter (where customer)::bigint as customers,
      count(value_paise)::bigint as valued,
      sum(value_paise)::bigint as revenue
    from c_template.period_leads(p_from, p_to, p_tz)
    group by 1, 2
  )
  select 'channel', c.channel,
    case when c.channel in ('meta_ads', 'google_ads', 'whatsapp') then coalesce(ads.spend, messages.spend) end,
    coalesce(ads.clicks, messages.clicks),
    ads.claimed,
    coalesce(g.leads, 0), coalesce(g.qualified, 0), coalesce(g.customers, 0), coalesce(g.valued, 0), g.revenue
  from channels c
  left join ads on ads.platform = c.ad_platform
  left join messages on messages.channel = c.channel
  left join grouped g on g.kind = 'channel' and g.source = c.channel
  union all
  select g.kind, g.source, null, null, null, g.leads, g.qualified, g.customers, g.valued, g.revenue
  from grouped g
  where g.kind = 'unmatched'
$$
