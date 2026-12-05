create function c_template.v_product_margin_by_channel(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (
  channel text,
  product_id text,
  title text,
  cost_paise bigint,
  units bigint,
  revenue_paise bigint,
  fees_paise bigint,
  ad_spend_paise bigint,
  margin_paise bigint
)
language sql stable
as $$
  with lines as (
    select p.channel, l.order_id, l.line_no, l.product_id,
      (l.qty - l.refunded_qty)::bigint as units,
      ((l.qty - l.refunded_qty) * l.price_paise)::bigint as revenue
    from c_template.period_channel_orders(p_from, p_to, p_tz) p
    join c_template.order_lines l on l.order_id = p.order_id
    where p.channel <> 'shopify'
  ),
  sold as (
    select channel, product_id, sum(units)::bigint as units, sum(revenue)::bigint as revenue
    from lines
    group by channel, product_id
  ),
  period_fees as (
    select * from c_template.channel_fees(p_from, p_to, p_tz)
  ),
  fees as (
    select l.channel, l.product_id, sum(f.fees_paise)::bigint as fees
    from lines l
    join period_fees f on f.order_id = l.order_id and f.line_no = l.line_no
    group by l.channel, l.product_id
  ),
  fees_known as (
    select distinct channel from period_fees
  ),
  ads as (
    select c_template.ad_channel(platform) as channel, product_id, sum(spend_paise)::bigint as spend
    from c_template.ad_daily
    where product_id is not null and date >= p_from and date < p_to
    group by 1, product_id
  ),
  ads_known as (
    select distinct c_template.ad_channel(platform) as channel
    from c_template.ad_daily
    where platform in ('amazon_ads', 'flipkart_ads') and date >= p_from and date < p_to
  ),
  marketplace as (
    select coalesce(s.channel, a.channel) as channel,
      coalesce(s.product_id, a.product_id) as product_id,
      coalesce(s.units, 0) as units,
      coalesce(s.revenue, 0) as revenue,
      a.spend
    from sold s
    full join ads a on a.channel = s.channel and a.product_id = s.product_id
  )
  select 'shopify'::text, m.product_id, m.title, m.cost_paise, m.units, m.revenue_paise, null::bigint,
    m.ad_spend_paise, m.margin_paise
  from c_template.v_product_margin(p_from, p_to, p_tz) m
  union all
  select costed.channel, costed.product_id, costed.title, costed.cost_paise, costed.units, costed.revenue,
    costed.fees, costed.spend,
    costed.revenue - costed.cost_paise * costed.units - costed.fees
      - case when costed.channel in ('amazon', 'flipkart') then costed.spend else 0 end
  from (
    select mk.channel, p.product_id, p.title, p.cost_paise, mk.units, mk.revenue,
      case when fk.channel is not null then coalesce(f.fees, 0) end as fees,
      case
        when ak.channel is not null then coalesce(mk.spend, 0)
        when mk.channel in ('amazon', 'flipkart') then null
      end as spend
    from marketplace mk
    join c_template.products p on p.product_id = mk.product_id
    left join fees f on f.channel = mk.channel and f.product_id = mk.product_id
    left join fees_known fk on fk.channel = mk.channel
    left join ads_known ak on ak.channel = mk.channel
  ) costed
  order by 1, 9 desc nulls last, 2
$$
