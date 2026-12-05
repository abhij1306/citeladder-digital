create function c_template.channel_fees(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (channel text, order_id text, line_no integer, product_id text, fees_paise bigint)
language sql stable
as $$
  select f.channel, f.order_id, f.line_no, l.product_id,
    (f.commission_paise + f.fixed_fee_paise + f.shipping_paise + f.returns_paise + f.tax_on_fees_paise)::bigint
  from c_template.marketplace_fees f
  join c_template.orders o on o.order_id = f.order_id
  join c_template.order_lines l on l.order_id = f.order_id and l.line_no = f.line_no
  where o.created_at >= (p_from::timestamp at time zone p_tz)
    and o.created_at < (p_to::timestamp at time zone p_tz)
  union all
  select f.channel, null, null, null,
    (f.commission_paise + f.fixed_fee_paise + f.shipping_paise + f.returns_paise + f.tax_on_fees_paise)::bigint
  from c_template.marketplace_fees f
  where f.order_id is null
    and f.posted_at >= (p_from::timestamp at time zone p_tz)
    and f.posted_at < (p_to::timestamp at time zone p_tz)
$$
