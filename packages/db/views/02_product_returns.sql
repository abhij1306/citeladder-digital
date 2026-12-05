create function c_template.product_returns(p_until timestamptz)
returns table (product_id text, units_sold bigint, units_returned bigint, return_rate double precision)
language sql stable
as $$
  select l.product_id,
    sum(l.qty)::bigint,
    sum(l.refunded_qty)::bigint,
    (sum(l.refunded_qty)::numeric / nullif(sum(l.qty), 0))::double precision
  from c_template.order_lines l
  join c_template.orders o on o.order_id = l.order_id
  where o.created_at >= p_until - interval '90 days'
    and o.created_at < p_until
    and o.channel = 'shopify'
    and o.cancelled_at is null
    and o.financial_status <> 'voided'
  group by l.product_id
$$
