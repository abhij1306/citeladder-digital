create function c_template.lead_ad_claims(p_from date, p_to date)
returns table (platform text, campaign_id text, spend_paise bigint, clicks bigint, claimed_leads double precision)
language sql stable
as $$
  select d.platform, d.campaign_id, sum(d.spend_paise)::bigint, sum(d.clicks)::bigint,
    case when bool_and(d.platform = 'google' or d.platform_leads is not null)
      then sum(case d.platform when 'google' then d.platform_orders else d.platform_leads end) end
  from c_template.ad_daily d
  where d.platform in ('meta', 'google') and d.date >= p_from and d.date < p_to
  group by d.platform, d.campaign_id
$$
