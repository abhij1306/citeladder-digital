with steps as (
  select f.step_ref, sum(f.entered) as entered, sum(f.orders) as orders
  from flow_steps_daily f
  where f.flow_ref = $3::jsonb ->> 'flow_ref'
    and f.date >= $1::date
    and f.date < $2::date
  group by f.step_ref
)
select sum(s.orders)::numeric / nullif(max(s.entered), 0) as value
from steps s
