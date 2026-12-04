select avg(v.mention_rate) as value
from visibility_weekly v
where v.week >= $1::date
  and v.week < $2::date
  and v.topic = $3::jsonb ->> 'topic'
