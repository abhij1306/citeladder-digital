select coalesce(sum(p.total_paise), 0)::bigint as value
from period_orders($1::date, $2::date, current_setting('TimeZone')) p
join order_attribution a on a.order_id = p.order_id
where a.method in ('utm', 'coupon')
  and a.channel = $3::jsonb ->> 'channel'
