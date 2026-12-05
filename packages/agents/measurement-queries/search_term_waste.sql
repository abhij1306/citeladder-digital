select coalesce(sum(s.spend_paise), 0)::bigint as value
from search_term_daily s
where s.date >= $1::date
  and s.date < $2::date
  and s.platform || ':' || s.campaign_id in (select jsonb_array_elements_text($3::jsonb -> 'campaigns'))
  and lower(s.search_term) in (select lower(jsonb_array_elements_text($3::jsonb -> 'terms')))
