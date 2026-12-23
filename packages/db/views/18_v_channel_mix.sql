create function c_template.v_channel_mix(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (
  channel text,
  orders bigint,
  units bigint,
  revenue_paise bigint,
  revenue_share double precision,
  fees_paise bigint,
  ad_spend_paise bigint,
  margin_paise bigint,
  out_of_stock_listings bigint,
  last_order_on date
)
language sql stable
as $$
  with kpis as (
    select *, channel <> 'shopify' as marketplace from c_template.v_home_kpis_by_channel(p_from, p_to, p_tz)
  ),
  sold as (
    select channel, product_id, sum(units)::bigint as units, sum(revenue_paise)::bigint as revenue
    from c_template.channel_lines(p_from, p_to, p_tz)
    group by channel, product_id
  ),
  products as (
    select s.channel, sum(s.units)::bigint as units,
      case when bool_and(p.cost_paise is not null) then sum(s.revenue - p.cost_paise * s.units)::bigint end as gross
    from sold s
    left join c_template.products p on p.product_id = s.product_id
    where s.units > 0 and (s.channel <> 'shopify' or p.product_id is not null)
    group by s.channel
  ),
  stock_outs as (
    select channel, count(*)::bigint as listings
    from c_template.listings
    where stock = 0 or status = 'out_of_stock'
    group by channel
  )
  select k.channel, k.orders, coalesce(p.units, 0), k.revenue_paise,
    k.revenue_paise::double precision / nullif(sum(k.revenue_paise) over (), 0),
    k.fees_paise, k.ad_spend_paise,
    p.gross - case when k.marketplace then k.fees_paise else 0 end
      - case when k.channel in ('amazon', 'flipkart') or not k.marketplace then k.ad_spend_paise else 0 end,
    case when k.marketplace then coalesce(so.listings, 0) end,
    (
      select (max(o.created_at) at time zone p_tz)::date
      from c_template.orders o
      where o.channel = k.channel and o.created_at < (p_to::timestamp at time zone p_tz)
    )
  from kpis k
  left join products p on p.channel = k.channel
  left join stock_outs so on so.channel = k.channel
  order by array_position(
    array['shopify', 'amazon', 'flipkart', 'blinkit', 'zepto', 'instamart', 'myntra', 'nykaa'],
    k.channel
  )
$$
