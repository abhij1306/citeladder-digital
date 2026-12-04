create view c_template.competitor_ads as
select
  a.id::text as ad_id,
  c.name as competitor,
  a.platform,
  a.format,
  a.status,
  a.start_date,
  a.first_seen,
  a.last_seen_active,
  a.last_seen_active - a.start_date as days_running,
  array(select jsonb_array_elements_text(a.tags -> 'angles') order by 1) as angles,
  a.tags ->> 'offer' as offer,
  a.tags ->> 'product_category' as product_category,
  a.tags ->> 'hook' as hook,
  a.copy_text,
  (
    select max(k.checked_at at time zone cl.timezone)::date
    from core.competitor_ad_checks k
    where k.client_id = a.client_id and k.competitor_ad_id = a.id
  ) as last_checked_on
from core.competitor_ads a
join core.competitors c on c.client_id = a.client_id and c.id = a.competitor_id
join core.clients cl on cl.id = a.client_id
where a.client_id = substr('c_template', 3)
