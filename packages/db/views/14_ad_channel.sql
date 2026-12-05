create function c_template.ad_channel(p_platform text)
returns text
language sql immutable
as $$
  select case p_platform
    when 'meta' then 'shopify'
    when 'google' then 'shopify'
    when 'amazon_ads' then 'amazon'
    when 'flipkart_ads' then 'flipkart'
  end
$$
