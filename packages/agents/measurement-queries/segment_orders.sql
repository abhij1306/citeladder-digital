with members as (
  select c.contact_key
  from contacts c
  where $3::jsonb ->> 'segment_id' = any(c.segments)
)
select case
  when exists (select 1 from members) then (
    select count(*)
    from period_orders($1::date, $2::date, current_setting('TimeZone')) p
    join orders o on o.order_id = p.order_id
    join members m on m.contact_key = o.customer_key
  )
end::bigint as value
