create function c_template.v_product_margin(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (
  product_id text,
  title text,
  mrp_paise bigint,
  cost_paise bigint,
  stock integer,
  units bigint,
  revenue_paise bigint,
  ad_spend_paise bigint,
  margin_paise bigint,
  return_rate double precision
)
language sql stable
as $$
  with gross as (
    select l.order_id, l.product_id, (l.qty - l.refunded_qty)::bigint as units,
      ((l.qty - l.refunded_qty) * l.price_paise)::numeric as gross,
      o.discount_paise,
      sum((l.qty - l.refunded_qty) * l.price_paise) over (partition by l.order_id) as order_gross
    from c_template.period_orders(p_from, p_to, p_tz) p
    join c_template.orders o on o.order_id = p.order_id
    join c_template.order_lines l on l.order_id = p.order_id
  ),
  lines as (
    select order_id, product_id, units,
      round(gross - coalesce(o_discount_share, 0))::bigint as revenue
    from (
      select *, discount_paise * gross / nullif(order_gross, 0) as o_discount_share from gross
    ) shared
  ),
  sold as (
    select product_id, sum(units)::bigint as units, sum(revenue)::bigint as revenue
    from lines
    group by product_id
  ),
  campaign_spend as (
    select platform, campaign_id, sum(spend_paise) as spend
    from c_template.ad_daily
    where platform in ('meta', 'google') and date >= p_from and date < p_to
    group by platform, campaign_id
  ),
  campaign_product as (
    select a.platform, a.campaign_id, l.product_id, sum(l.revenue) as revenue
    from lines l
    join c_template.order_attribution a on a.order_id = l.order_id
    where a.method in ('coupon', 'utm')
    group by a.platform, a.campaign_id, l.product_id
  ),
  shares as (
    select platform, campaign_id, product_id,
      revenue::numeric / nullif(sum(revenue) over (partition by platform, campaign_id), 0) as share
    from campaign_product
  ),
  ads_known as (
    select exists (
      select 1 from c_template.ad_daily where platform in ('meta', 'google') and date >= p_from and date < p_to
    ) as known
  ),
  product_ads as (
    select s.product_id, round(sum(cs.spend * s.share))::bigint as spend
    from shares s
    join campaign_spend cs on cs.platform = s.platform and cs.campaign_id = s.campaign_id
    group by s.product_id
  )
  select p.product_id, p.title, p.mrp_paise, p.cost_paise, p.stock,
    coalesce(s.units, 0),
    coalesce(s.revenue, 0),
    case when k.known then coalesce(pa.spend, 0) end,
    coalesce(s.revenue, 0) - p.cost_paise * coalesce(s.units, 0) - case when k.known then coalesce(pa.spend, 0) end,
    r.return_rate
  from c_template.products p
  cross join ads_known k
  left join sold s on s.product_id = p.product_id
  left join product_ads pa on pa.product_id = p.product_id
  left join c_template.product_returns(p_to::timestamp at time zone p_tz) r on r.product_id = p.product_id
  order by 9 desc nulls last, p.product_id
$$
