create function c_template.v_creative_health(p_to date, p_weeks integer default 7)
returns table (
  platform text,
  creative_id text,
  name text,
  format text,
  channel text,
  spend_paise bigint,
  impressions bigint,
  clicks bigint,
  weekly_impressions bigint[],
  weekly_clicks bigint[]
)
language sql stable
as $$
  with weeks as (
    select g as week_no, p_to - (p_weeks - g) * 7 as lo, p_to - (p_weeks - g - 1) * 7 as hi
    from generate_series(0, p_weeks - 1) g
  ),
  weekly as (
    select c.platform, c.creative_id, w.week_no,
      sum(d.spend_paise) as spend, sum(d.impressions) as impressions, sum(d.clicks) as clicks
    from c_template.creatives c
    cross join weeks w
    left join c_template.creative_daily d
      on d.platform = c.platform and d.creative_id = c.creative_id and d.date >= w.lo and d.date < w.hi
    group by c.platform, c.creative_id, w.week_no
  )
  select c.platform, c.creative_id, c.name, c.format, c.channel,
    sum(w.spend)::bigint,
    sum(w.impressions)::bigint,
    sum(w.clicks)::bigint,
    array_agg(coalesce(w.impressions, 0)::bigint order by w.week_no),
    array_agg(coalesce(w.clicks, 0)::bigint order by w.week_no)
  from c_template.creatives c
  join weekly w on w.platform = c.platform and w.creative_id = c.creative_id
  group by c.platform, c.creative_id, c.name, c.format, c.channel
  having sum(w.impressions) > 0
  order by sum(w.spend) desc nulls last, c.creative_id
$$
