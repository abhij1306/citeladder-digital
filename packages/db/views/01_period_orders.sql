create function c_template.period_orders(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (order_id text, created_at timestamptz, total_paise bigint)
language sql stable
as $$
  select o.order_id, o.created_at, o.total_paise
  from c_template.period_channel_orders(p_from, p_to, p_tz) o
  where o.channel = 'shopify'
$$
