select case
  when exists (select 1 from landing_page_events_daily seen where seen.event = $3::jsonb ->> 'goal')
  then (
    select coalesce(sum(e.sessions), 0)
    from landing_page_events_daily e
    where e.date >= $1::date
      and e.date < $2::date
      and e.event = $3::jsonb ->> 'goal'
      and e.landing_page = $3::jsonb ->> 'page'
  )
end::bigint as value
