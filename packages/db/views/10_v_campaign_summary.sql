create function c_template.v_campaign_summary(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (
  platform text,
  campaign_id text,
  name text,
  status text,
  audience text,
  scheduled_at timestamptz,
  spend_paise bigint,
  clicks bigint,
  orders bigint,
  revenue_paise bigint
)
language sql stable
as $$
  with ads as (
    select platform, campaign_id, sum(spend_paise)::bigint as spend, sum(clicks)::bigint as clicks
    from c_template.ad_daily
    where platform in ('meta', 'google') and date >= p_from and date < p_to
    group by platform, campaign_id
  ),
  messages as (
    select channel as platform, campaign_ref as campaign_id, sum(cost_paise)::bigint as spend,
      sum(clicked)::bigint as clicks
    from c_template.messaging_daily
    where date >= p_from and date < p_to
    group by channel, campaign_ref
  ),
  social as (
    select 'social'::text as platform, campaign_ref as campaign_id, sum(clicks)::bigint as clicks
    from c_template.social_posts
    where campaign_ref is not null
      and published_at >= (p_from::timestamp at time zone p_tz)
      and published_at < (p_to::timestamp at time zone p_tz)
    group by campaign_ref
  ),
  matched as (
    select a.platform, a.campaign_id, count(*)::bigint as orders, sum(p.total_paise)::bigint as revenue
    from c_template.period_orders(p_from, p_to, p_tz) p
    join c_template.order_attribution a on a.order_id = p.order_id
    where a.method in ('coupon', 'utm')
    group by a.platform, a.campaign_id
  )
  select c.platform, c.campaign_id, c.name, c.status, c.audience, c.scheduled_at,
    case when c.platform = 'whatsapp' then messages.spend else ads.spend end,
    coalesce(ads.clicks, messages.clicks, social.clicks),
    case
      when matched.orders is not null then matched.orders
      when coalesce(ads.campaign_id, messages.campaign_id, social.campaign_id) is not null then 0
    end,
    case
      when matched.revenue is not null then matched.revenue
      when coalesce(ads.campaign_id, messages.campaign_id, social.campaign_id) is not null then 0
    end
  from c_template.campaigns c
  left join ads on ads.platform = c.platform and ads.campaign_id = c.campaign_id
  left join messages on messages.platform = c.platform and messages.campaign_id = c.campaign_id
  left join social on social.platform = c.platform and social.campaign_id = c.campaign_id
  left join matched on matched.platform = c.platform and matched.campaign_id = c.campaign_id
  where c.platform not in ('amazon_ads', 'flipkart_ads')
  order by
    array_position(array['live', 'scheduled', 'paused', 'draft', 'ended'], c.status) nulls last,
    10 desc nulls last,
    c.name,
    c.campaign_id
$$
