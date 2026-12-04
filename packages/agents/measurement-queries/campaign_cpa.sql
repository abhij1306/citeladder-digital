with picked as (
  select jsonb_array_elements_text($3::jsonb -> 'campaigns') as campaign
),
spend as (
  select coalesce(sum(d.spend_paise), 0) as spend_paise
  from ad_daily d
  where d.date >= $1::date
    and d.date < $2::date
    and d.platform || ':' || d.campaign_id in (select campaign from picked)
),
matched as (
  select count(*) as orders
  from period_orders($1::date, $2::date, current_setting('TimeZone')) p
  join order_attribution a on a.order_id = p.order_id
  where a.method in ('utm', 'coupon')
    and a.platform || ':' || a.campaign_id in (select campaign from picked)
)
select spend.spend_paise::numeric / nullif(matched.orders, 0) as value
from spend, matched
