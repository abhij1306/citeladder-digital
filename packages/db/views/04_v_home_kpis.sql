create function c_template.v_home_kpis(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (
  orders bigint,
  revenue_paise bigint,
  matched_orders bigint,
  matched_revenue_paise bigint,
  ad_spend_paise bigint,
  message_cost_paise bigint,
  spend_paise bigint,
  return_on_spend double precision,
  new_contacts bigint
)
language sql stable
as $$
  with period as (
    select p.order_id, p.total_paise, a.method
    from c_template.period_orders(p_from, p_to, p_tz) p
    left join c_template.order_attribution a on a.order_id = p.order_id
  ),
  sales as (
    select count(*)::bigint as orders,
      coalesce(sum(total_paise), 0)::bigint as revenue,
      count(*) filter (where method in ('coupon', 'utm'))::bigint as matched_orders,
      coalesce(sum(total_paise) filter (where method in ('coupon', 'utm')), 0)::bigint as matched_revenue
    from period
  ),
  ads as (
    select sum(spend_paise)::bigint as spend from c_template.ad_daily
    where platform in ('meta', 'google') and date >= p_from and date < p_to
  ),
  messages as (
    select sum(cost_paise)::bigint as cost from c_template.messaging_daily where date >= p_from and date < p_to
  ),
  contacts as (
    select count(*)::bigint as added
    from c_template.contacts
    where (email_opt_in or wa_opt_in)
      and consent_at >= (p_from::timestamp at time zone p_tz)
      and consent_at < (p_to::timestamp at time zone p_tz)
  )
  select s.orders, s.revenue, s.matched_orders, s.matched_revenue,
    a.spend, m.cost,
    case when a.spend is null and m.cost is null then null else coalesce(a.spend, 0) + coalesce(m.cost, 0) end,
    s.matched_revenue::double precision / nullif(coalesce(a.spend, 0) + coalesce(m.cost, 0), 0),
    c.added
  from sales s, ads a, messages m, contacts c
$$
