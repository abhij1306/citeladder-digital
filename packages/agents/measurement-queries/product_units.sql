select coalesce(sum(l.qty - l.refunded_qty), 0)::bigint as value
from period_orders($1::date, $2::date, current_setting('TimeZone')) p
join order_lines l on l.order_id = p.order_id
where l.product_id in (select jsonb_array_elements_text($3::jsonb -> 'product_ids'))
