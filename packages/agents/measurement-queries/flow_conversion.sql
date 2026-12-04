with daily as (
  select f.date, max(f.entered) as entrants, sum(f.orders) as orders
  from flow_steps_daily f
  where f.flow_ref = $3::jsonb ->> 'flow_ref'
    and f.date >= $1::date
    and f.date < $2::date
  group by f.date
)
select sum(d.orders)::numeric / nullif(sum(d.entrants), 0) as value
from daily d
