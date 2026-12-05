create function c_template.v_stock_cover(p_as_of date, p_days integer, p_tz text default 'Asia/Kolkata')
returns table (
  channel text,
  product_id text,
  title text,
  stock integer,
  units_sold bigint,
  daily_units double precision,
  days_cover double precision,
  ad_spend_paise bigint,
  ads_running boolean
)
language sql stable
as $$
  with stock as (
    select 'shopify'::text as channel, p.product_id, p.stock
    from c_template.products p
    union all
    select l.channel, l.product_id, l.stock
    from c_template.listings l
  ),
  sold as (
    select o.channel, l.product_id, sum(l.qty - l.refunded_qty)::bigint as units
    from c_template.period_channel_orders(p_as_of - p_days, p_as_of, p_tz) o
    join c_template.order_lines l on l.order_id = o.order_id
    group by o.channel, l.product_id
  ),
  ads as (
    select c_template.ad_channel(platform) as channel, product_id,
      sum(spend_paise)::bigint as spend,
      bool_or(spend_paise > 0 and date = p_as_of - 1) as running
    from c_template.ad_daily
    where product_id is not null and date >= p_as_of - p_days and date < p_as_of
    group by 1, product_id
  ),
  ads_known as (
    select distinct c_template.ad_channel(platform) as channel
    from c_template.ad_daily
    where platform in ('amazon_ads', 'flipkart_ads') and date >= p_as_of - p_days and date < p_as_of
  )
  select s.channel, s.product_id, p.title, s.stock,
    coalesce(sold.units, 0),
    coalesce(sold.units, 0)::double precision / p_days,
    s.stock::double precision * p_days / nullif(sold.units, 0),
    case when ak.channel is not null then coalesce(a.spend, 0) end,
    case when ak.channel is not null then coalesce(a.running, false) end
  from stock s
  join c_template.products p on p.product_id = s.product_id
  left join sold on sold.channel = s.channel and sold.product_id = s.product_id
  left join ads a on a.channel = s.channel and a.product_id = s.product_id
  left join ads_known ak on ak.channel = s.channel
  order by 7 nulls last, 1, 2
$$
