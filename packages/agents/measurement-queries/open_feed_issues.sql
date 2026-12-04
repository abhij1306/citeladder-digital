select count(*)::bigint as value
from feed_issues f
where f.issue = $3::jsonb ->> 'issue'
  and f.first_seen < $2::date
  and f.last_seen >= greatest($1::date, $2::date - 1)
  and (
    $3::jsonb -> 'item_refs' is null
    or f.item_ref in (select jsonb_array_elements_text($3::jsonb -> 'item_refs'))
  )
