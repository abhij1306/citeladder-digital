create function c_template.v_lead_campaigns(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (
  platform text,
  campaign_id text,
  name text,
  status text,
  spend_paise bigint,
  clicks bigint,
  claimed_leads double precision,
  leads bigint,
  qualified bigint,
  customers bigint,
  valued_customers bigint,
  revenue_paise bigint,
  cost_per_lead_paise bigint,
  cost_per_qualified_lead_paise bigint,
  cost_per_customer_paise bigint
)
language sql stable
as $$
  with grouped as (
    select platform, campaign_id, count(*)::bigint as leads,
      count(*) filter (where qualified)::bigint as qualified,
      count(*) filter (where customer)::bigint as customers,
      count(value_paise)::bigint as valued,
      sum(value_paise)::bigint as revenue
    from c_template.period_leads(p_from, p_to, p_tz)
    where campaign_id is not null
    group by platform, campaign_id
  )
  select c.platform, c.campaign_id, c.name, c.status, a.spend_paise, a.clicks, a.claimed_leads,
    coalesce(g.leads, 0), coalesce(g.qualified, 0), coalesce(g.customers, 0), coalesce(g.valued, 0), g.revenue,
    round(a.spend_paise::numeric / nullif(g.leads, 0))::bigint,
    round(a.spend_paise::numeric / nullif(g.qualified, 0))::bigint,
    round(a.spend_paise::numeric / nullif(g.customers, 0))::bigint
  from c_template.campaigns c
  left join c_template.lead_ad_claims(p_from, p_to) a on a.platform = c.platform and a.campaign_id = c.campaign_id
  left join grouped g on g.platform = c.platform and g.campaign_id = c.campaign_id
  where a.campaign_id is not null or g.campaign_id is not null
  order by a.spend_paise desc nulls last, c.name, c.campaign_id
$$
