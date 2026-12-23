select sum(f.claimed_leads)::numeric / nullif(sum(f.leads), 0) as value
from v_lead_campaigns($1::date, $2::date, current_setting('TimeZone')) f
where f.platform || ':' || f.campaign_id in (select jsonb_array_elements_text($3::jsonb -> 'campaigns'))
