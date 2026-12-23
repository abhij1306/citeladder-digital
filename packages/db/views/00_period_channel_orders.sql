create function c_template.period_channel_orders(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (order_id text, channel text, created_at timestamptz, total_paise bigint, discount_paise bigint)
language sql stable
as $$
  select o.order_id, o.channel, o.created_at, o.total_paise, o.discount_paise
  from c_template.orders o
  where o.created_at >= (p_from::timestamp at time zone p_tz)
    and o.created_at < (p_to::timestamp at time zone p_tz)
    and o.cancelled_at is null
    and o.financial_status not in ('refunded', 'voided')
$$
