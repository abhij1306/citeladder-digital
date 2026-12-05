create function c_template.v_home_kpis_by_channel(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (
  channel text,
  orders bigint,
  revenue_paise bigint,
  fees_paise bigint,
  ad_spend_paise bigint
)
language sql stable
as $$
  with sales as (
    select channel, count(*)::bigint as orders, sum(total_paise)::bigint as revenue
    from c_template.period_channel_orders(p_from, p_to, p_tz)
    group by channel
  ),
  fees as (
    select channel, sum(fees_paise)::bigint as fees
    from c_template.channel_fees(p_from, p_to, p_tz)
    group by channel
  ),
  ads as (
    select c_template.ad_channel(platform) as channel, sum(spend_paise)::bigint as spend
    from c_template.ad_daily
    where date >= p_from and date < p_to
    group by 1
  ),
  channels as (
    select channel from sales
    union
    select channel from fees
    union
    select channel from ads
  )
  select c.channel,
    coalesce(s.orders, 0),
    coalesce(s.revenue, 0),
    f.fees,
    a.spend
  from channels c
  left join sales s on s.channel = c.channel
  left join fees f on f.channel = c.channel
  left join ads a on a.channel = c.channel
  order by array_position(
    array['shopify', 'amazon', 'flipkart', 'blinkit', 'zepto', 'instamart', 'myntra', 'nykaa'],
    c.channel
  )
$$
