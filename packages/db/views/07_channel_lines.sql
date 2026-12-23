create function c_template.channel_lines(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (channel text, order_id text, line_no integer, product_id text, units bigint, revenue_paise bigint)
language sql stable
as $$
  select g.channel, g.order_id, g.line_no, g.product_id, g.units,
    round(g.gross - coalesce(g.discount_paise * g.gross / nullif(g.order_gross, 0), 0))::bigint
  from (
    select o.channel, l.order_id, l.line_no, l.product_id, o.discount_paise,
      (l.qty - l.refunded_qty)::bigint as units,
      ((l.qty - l.refunded_qty) * l.price_paise)::numeric as gross,
      sum((l.qty - l.refunded_qty) * l.price_paise) over (partition by o.channel, l.order_id) as order_gross
    from c_template.period_channel_orders(p_from, p_to, p_tz) o
    join c_template.order_lines l on l.order_id = o.order_id
  ) g
$$
