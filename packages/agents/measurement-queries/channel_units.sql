select coalesce(sum(l.qty - l.refunded_qty), 0)::bigint as value
from period_channel_orders($1::date, $2::date, current_setting('TimeZone')) o
join order_lines l on l.order_id = o.order_id
where o.channel = $3::jsonb ->> 'channel'
  and (
    $3::jsonb -> 'product_ids' is null
    or l.product_id in (select jsonb_array_elements_text($3::jsonb -> 'product_ids'))
  )
