create view c_template.product_returns_90d as
select product_id, units_sold, units_returned, return_rate
from c_template.product_returns(now())
