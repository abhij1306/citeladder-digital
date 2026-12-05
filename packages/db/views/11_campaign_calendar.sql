create function c_template.campaign_calendar(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (platform text, ref text, title text, post_channel text, scheduled_at timestamptz)
language sql stable
as $$
  select c.platform, c.campaign_id, c.name, null::text, c.scheduled_at
  from c_template.campaigns c
  where c.platform not in ('amazon_ads', 'flipkart_ads')
    and c.scheduled_at >= (p_from::timestamp at time zone p_tz)
    and c.scheduled_at < (p_to::timestamp at time zone p_tz)
  union all
  select 'social', s.post_id, s.title, s.channel, s.scheduled_at
  from c_template.social_posts s
  where s.scheduled_at >= (p_from::timestamp at time zone p_tz)
    and s.scheduled_at < (p_to::timestamp at time zone p_tz)
  order by 5, 3, 2
$$
