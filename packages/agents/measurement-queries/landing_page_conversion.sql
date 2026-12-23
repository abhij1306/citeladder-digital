select round(
  100.0 * sum(e.sessions) filter (where e.event = $3::jsonb ->> 'goal')
    / nullif(sum(e.sessions) filter (where e.event = 'session'), 0),
  2
) as value
from landing_page_events_daily e
where e.date >= $1::date
  and e.date < $2::date
  and e.landing_page = $3::jsonb ->> 'page'
