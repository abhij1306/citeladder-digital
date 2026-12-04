create view c_template.v_segment_summary as
select segment_id, name, size, email_reachable, wa_reachable, ad_audience_ref, flows
from c_template.segments
order by size desc nulls last, segment_id
