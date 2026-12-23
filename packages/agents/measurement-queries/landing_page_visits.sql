select sum(e.sessions)::bigint as value
from landing_page_events_daily e
where e.date >= $1::date
  and e.date < $2::date
  and e.event = 'session'
  and e.landing_page = $3::jsonb ->> 'page'
