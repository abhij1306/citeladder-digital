select round(100.0 * sum(d.spend_paise) / nullif(sum(d.platform_revenue_paise), 0), 1) as value
from ad_daily d
where d.date >= $1::date
  and d.date < $2::date
  and d.platform || ':' || d.campaign_id in (select jsonb_array_elements_text($3::jsonb -> 'campaigns'))
