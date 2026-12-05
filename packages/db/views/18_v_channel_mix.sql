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
  products as (
    select channel, sum(units)::bigint as units,
      case when bool_and(cost_paise is not null) then sum(revenue_paise - cost_paise * units)::bigint end as gross
    from c_template.v_product_margin_by_channel(p_from, p_to, p_tz)
    where units > 0
    group by channel
  ),
  stock_outs as (
    select channel, count(*)::bigint as listings
    from c_template.listings
    where stock = 0 or status = 'out_of_stock'
    group by channel
  ),
  last_orders as (
    select channel, max((created_at at time zone p_tz)::date) as last_on
    from c_template.orders
    where created_at < (p_to::timestamp at time zone p_tz)
    group by channel
  )
  select k.channel, k.orders, coalesce(p.units, 0), k.revenue_paise,
    k.revenue_paise::double precision / nullif(sum(k.revenue_paise) over (), 0),
    k.fees_paise, k.ad_spend_paise,
    p.gross - case when k.marketplace then k.fees_paise else 0 end
      - case when k.channel in ('amazon', 'flipkart') or not k.marketplace then k.ad_spend_paise else 0 end,
    case when k.marketplace then coalesce(so.listings, 0) end,
    lo.last_on
  from kpis k
  left join products p on p.channel = k.channel
  left join stock_outs so on so.channel = k.channel
  left join last_orders lo on lo.channel = k.channel
  order by array_position(
    array['shopify', 'amazon', 'flipkart', 'blinkit', 'zepto', 'instamart', 'myntra', 'nykaa'],
    k.channel
  )
$$
