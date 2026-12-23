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
  with costs as (
    select platform, campaign_id, spend_paise, clicks, claimed_leads from c_template.lead_ad_claims(p_from, p_to)
    union all
    select channel, campaign_ref, case when channel = 'whatsapp' then sum(cost_paise)::bigint end,
      sum(clicked)::bigint, null
    from c_template.messaging_daily
    where date >= p_from and date < p_to
    group by channel, campaign_ref
  ),
  grouped as (
    select platform, campaign_id, count(*)::bigint as leads,
      count(*) filter (where qualified)::bigint as qualified,
      count(*) filter (where customer)::bigint as customers,
      count(value_paise)::bigint as valued,
      sum(value_paise)::bigint as revenue
    from c_template.period_leads(p_from, p_to, p_tz)
    where campaign_id is not null
    group by platform, campaign_id
  ),
  active as (
    select platform, campaign_id from costs
    union
    select platform, campaign_id from grouped
  )
  select p.platform, p.campaign_id, coalesce(c.name, p.campaign_id), c.status, a.spend_paise, a.clicks, a.claimed_leads,
    coalesce(g.leads, 0), coalesce(g.qualified, 0), coalesce(g.customers, 0), coalesce(g.valued, 0), g.revenue,
    round(a.spend_paise::numeric / nullif(g.leads, 0))::bigint,
    round(a.spend_paise::numeric / nullif(g.qualified, 0))::bigint,
    round(a.spend_paise::numeric / nullif(g.customers, 0))::bigint
  from active p
  left join c_template.campaigns c on c.platform = p.platform and c.campaign_id = p.campaign_id
  left join costs a on a.platform = p.platform and a.campaign_id = p.campaign_id
  left join grouped g on g.platform = p.platform and g.campaign_id = p.campaign_id
  order by a.spend_paise desc nulls last, c.name, p.campaign_id
$$
