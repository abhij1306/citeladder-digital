insert into c_template.orders (order_id, created_at, total_paise, discount_paise, financial_status, cancelled_at, channel, region_state) values
  ('a1', '2026-11-05T06:00:00Z', 1100000, 0, 'paid', null, 'amazon', 'Karnataka'),
  ('a2', '2026-11-25T06:00:00Z', 300000, 0, 'paid', null, 'amazon', 'Delhi'),
  ('a3', '2026-11-26T06:00:00Z', 1100000, 0, 'paid', '2026-11-26T09:00:00Z', 'amazon', 'Kerala'),
  ('f1', '2026-11-20T06:00:00Z', 160000, 10000, 'paid', null, 'flipkart', 'Gujarat'),
  ('b1', '2026-11-28T06:00:00Z', 199900, 0, 'paid', null, 'blinkit', 'Maharashtra'),
  ('f2', '2026-11-21T06:00:00Z', 170000, 0, 'paid', null, 'flipkart', 'Gujarat'),
  ('z1', '2026-11-22T06:00:00Z', 90000, 0, 'paid', null, 'zepto', 'Delhi');

insert into c_template.order_lines (order_id, line_no, product_id, qty, price_paise) values
  ('a1', 1, 'p1', 1, 1100000),
  ('a2', 1, 'p2', 2, 150000),
  ('a3', 1, 'p1', 1, 1100000),
  ('f1', 1, 'p2', 1, 170000),
  ('b1', 1, 'p2', 1, 199900),
  ('f2', 1, 'p2', 1, 170000),
  ('z1', 1, 'unlisted-sku', 1, 90000);

insert into c_template.marketplace_fees
  (fee_id, channel, order_id, line_no, settlement_ref, posted_at, commission_paise, fixed_fee_paise, shipping_paise, returns_paise, ad_deduction_paise, tax_on_fees_paise) values
  ('fa1', 'amazon', 'a1', 1, null, '2026-11-05T06:00:00Z', 187000, 6100, 25000, 0, 50000, 39348),
  ('fa2', 'amazon', 'a2', 1, null, '2026-11-25T06:00:00Z', 51000, 6100, 9000, 0, 0, 11898),
  ('fa3', 'amazon', 'a3', 1, null, '2026-11-26T06:00:00Z', 187000, 6100, 25000, 0, 0, 39348),
  ('ff1', 'flipkart', 'f1', 1, null, '2026-11-20T06:00:00Z', 25500, 7000, 0, 0, 0, 5850),
  ('fb1', 'blinkit', 'b1', 1, null, '2026-11-28T06:00:00Z', 49975, 0, 0, 0, 0, 8996),
  ('fz1', 'zepto', 'z1', 1, null, '2026-11-22T06:00:00Z', 22500, 0, 0, 0, 0, 4050),
  ('fs1', 'amazon', null, null, 'S-1', '2026-11-30T10:00:00Z', 0, 0, 0, 20000, 0, 0),
  ('fs0', 'amazon', null, null, 'S-0', '2026-10-30T10:00:00Z', 0, 0, 0, 90000, 0, 0);

insert into c_template.campaigns (platform, campaign_id, name, status, daily_budget_paise) values
  ('amazon_ads', 'amz1', 'SP | King bed cover', 'live', 50000),
  ('amazon_ads', 'amz2', 'SP | Cushion covers', 'live', 20000);

insert into c_template.ad_daily (platform, campaign_id, ad_id, date, spend_paise, impressions, clicks, platform_orders, platform_revenue_paise, product_id) values
  ('amazon_ads', 'amz1', 'ad1', '2026-11-10', 300000, 9000, 200, 1, 1100000, 'p1'),
  ('amazon_ads', 'amz2', 'ad2', '2026-11-30', 10000, 900, 12, 0, 0, 'p2');

insert into c_template.listings (channel, product_id, channel_product_id, price_paise, mrp_paise, stock, status, available, observed_at) values
  ('amazon', 'p1', 'B0TEST0001', 1100000, 1299900, 0, 'out_of_stock', false, '2026-11-30T16:00:00Z'),
  ('amazon', 'p2', 'B0TEST0002', 150000, 199900, 6, 'active', true, '2026-11-30T16:00:00Z'),
  ('flipkart', 'p2', 'BDCFTEST00000002', 170000, 199900, 50, 'active', true, '2026-11-30T16:00:00Z');

insert into c_template.product_channel_map (channel, channel_product_id, product_id, match_status) values
  ('amazon', 'B0TEST0001', 'p1', 'confirmed'),
  ('amazon', 'B0TEST0002', 'p2', 'confirmed'),
  ('flipkart', 'BDCFTEST00000002', 'p2', 'suggested'),
  ('amazon', 'B0TESTBNDL', null, 'unmatched');
