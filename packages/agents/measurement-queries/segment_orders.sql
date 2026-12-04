select count(*)::bigint as value
from period_orders($1::date, $2::date, current_setting('TimeZone')) p
join orders o on o.order_id = p.order_id
join contacts c on c.contact_key = o.customer_key
where $3::jsonb ->> 'segment_id' = any(c.segments)
