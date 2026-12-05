select sum(m.margin_paise)::bigint as value
from v_product_margin_by_channel($1::date, $2::date, current_setting('TimeZone')) m
where m.channel = $3::jsonb ->> 'channel'
  and m.product_id in (select jsonb_array_elements_text($3::jsonb -> 'product_ids'))
