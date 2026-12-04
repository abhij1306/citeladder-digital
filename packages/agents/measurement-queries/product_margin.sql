select sum(m.margin_paise)::bigint as value
from v_product_margin($1::date, $2::date) m
where m.product_id in (select jsonb_array_elements_text($3::jsonb -> 'product_ids'))
