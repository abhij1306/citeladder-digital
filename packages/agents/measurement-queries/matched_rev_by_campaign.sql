select coalesce(sum(p.total_paise), 0)::bigint as value
from period_orders($1::date, $2::date, current_setting('TimeZone')) p
join order_attribution a on a.order_id = p.order_id
where a.method in ('utm', 'coupon')
  and a.platform || ':' || a.campaign_id in (select jsonb_array_elements_text($3::jsonb -> 'campaigns'))
