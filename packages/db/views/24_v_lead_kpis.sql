create function c_template.v_lead_kpis(p_from date, p_to date, p_tz text default 'Asia/Kolkata')
returns table (
  leads bigint,
  qualified bigint,
  customers bigint,
  valued_customers bigint,
  revenue_paise bigint,
  priced_leads bigint,
  priced_qualified bigint,
  priced_customers bigint,
  spend_paise bigint,
  cost_per_lead_paise bigint,
  cost_per_qualified_lead_paise bigint,
  cost_per_customer_paise bigint,
  claimed_leads double precision,
  ad_leads bigint,
  over_claimed_leads bigint
)
language sql stable
as $$
  with totals as (
    select coalesce(sum(leads), 0)::bigint as leads, coalesce(sum(qualified), 0)::bigint as qualified,
      coalesce(sum(customers), 0)::bigint as customers, coalesce(sum(valued_customers), 0)::bigint as valued,
      sum(revenue_paise)::bigint as revenue,
      coalesce(sum(leads) filter (where spend_paise is not null), 0)::bigint as priced_leads,
      coalesce(sum(qualified) filter (where spend_paise is not null), 0)::bigint as priced_qualified,
      coalesce(sum(customers) filter (where spend_paise is not null), 0)::bigint as priced_customers,
      sum(spend_paise)::bigint as spend,
      case when bool_and(claimed_leads is not null) filter (where source in ('meta_ads', 'google_ads') and clicks is not null)
        then sum(claimed_leads) end as claimed,
      coalesce(sum(leads) filter (where claimed_leads is not null), 0)::bigint as ad_leads
    from c_template.v_lead_channels(p_from, p_to, p_tz)
  )
  select t.leads, t.qualified, t.customers, t.valued, t.revenue, t.priced_leads, t.priced_qualified,
    t.priced_customers, t.spend,
    round(t.spend::numeric / nullif(t.priced_leads, 0))::bigint,
    round(t.spend::numeric / nullif(t.priced_qualified, 0))::bigint,
    round(t.spend::numeric / nullif(t.priced_customers, 0))::bigint,
    t.claimed, t.ad_leads,
    case when t.claimed is null then null else greatest(0, round(t.claimed::numeric) - t.ad_leads)::bigint end
  from totals t
$$
