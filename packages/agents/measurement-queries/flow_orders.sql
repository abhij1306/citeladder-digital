select coalesce(sum(f.orders), 0)::bigint as value
from flow_steps_daily f
where f.flow_ref = $3::jsonb ->> 'flow_ref'
  and f.date >= $1::date
  and f.date < $2::date
