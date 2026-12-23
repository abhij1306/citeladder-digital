create function c_template.period_leads(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (
  record_source text,
  lead_ref text,
  created_at timestamptz,
  stage text,
  qualified boolean,
  customer boolean,
  value_paise bigint,
  method text,
  channel text,
  platform text,
  campaign_id text,
  origin text
)
language sql stable
as $$
  select l.record_source, l.lead_ref, l.created_at, l.stage, l.qualified, l.stage = 'won', l.value_paise,
    coalesce(a.method, 'none'), a.channel, a.platform, a.campaign_id, coalesce(a.origin, 'not_recorded')
  from c_template.leads l
  left join c_template.lead_attribution a on a.record_source = l.record_source and a.lead_ref = l.lead_ref
  where l.created_at >= (p_from::timestamp at time zone p_tz)
    and l.created_at < (p_to::timestamp at time zone p_tz)
$$
