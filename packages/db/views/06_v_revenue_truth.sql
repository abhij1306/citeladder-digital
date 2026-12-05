create function c_template.v_revenue_truth(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (
  shopify_orders bigint,
  shopify_revenue_paise bigint,
  matched_orders bigint,
  matched_revenue_paise bigint,
  claimed_orders double precision,
  claimed_revenue_paise bigint,
  ad_claimed_orders double precision,
  paid_landed_orders bigint,
  over_claimed_orders bigint,
  unmatched_by_source jsonb
)
language sql stable
as $$
  with period as (
    select p.order_id, p.total_paise, a.method, a.platform, coalesce(a.landing_source, 'unattributed') as landing_source
    from c_template.period_orders(p_from, p_to, p_tz) p
    left join c_template.order_attribution a on a.order_id = p.order_id
  ),
  sales as (
    select count(*)::bigint as orders,
      coalesce(sum(total_paise), 0)::bigint as revenue,
      count(*) filter (where method in ('coupon', 'utm'))::bigint as matched_orders,
      coalesce(sum(total_paise) filter (where method in ('coupon', 'utm')), 0)::bigint as matched_revenue,
      count(*) filter (where platform in ('meta', 'google'))::bigint as paid_landed
    from period
  ),
  unmatched as (
    select coalesce(
      jsonb_object_agg(landing_source, jsonb_build_object('orders', orders, 'revenue_paise', revenue)),
      '{}'::jsonb
    ) as by_source
    from (
      select landing_source, count(*) as orders, sum(total_paise) as revenue
      from period
      where method is null or method = 'none'
      group by landing_source
    ) grouped
  ),
  ads as (
    select sum(platform_orders) as claimed, sum(platform_revenue_paise)::bigint as revenue
    from c_template.ad_daily
    where platform in ('meta', 'google') and date >= p_from and date < p_to
  ),
  messages as (
    select sum(orders)::double precision as claimed, sum(revenue_paise)::bigint as revenue
    from c_template.messaging_daily
    where date >= p_from and date < p_to
  )
  select s.orders, s.revenue, s.matched_orders, s.matched_revenue,
    case when a.claimed is null and m.claimed is null then null else coalesce(a.claimed, 0) + coalesce(m.claimed, 0) end,
    case when a.revenue is null and m.revenue is null then null else coalesce(a.revenue, 0) + coalesce(m.revenue, 0) end,
    a.claimed,
    s.paid_landed,
    case when a.claimed is null then null else greatest(0, round(a.claimed::numeric) - s.paid_landed)::bigint end,
    u.by_source
  from sales s, unmatched u, ads a, messages m
$$
