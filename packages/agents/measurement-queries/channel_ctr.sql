select sum(d.clicks)::numeric / nullif(sum(d.impressions), 0) as value
from creative_daily d
join creatives c on c.platform = d.platform and c.creative_id = d.creative_id
where d.date >= $1::date
  and d.date < $2::date
  and c.channel = $3::jsonb ->> 'channel'
