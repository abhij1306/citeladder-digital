insert into c_template.products (product_id, title, handle, mrp_paise, cost_paise, stock, status) values
  ('p1', 'King bed cover set', 'king-bed-cover-set', 1299900, 600000, 42, 'active'),
  ('p2', 'Cushion cover set of 5', 'cushion-cover-set', 199900, 112200, 160, 'active'),
  ('p3', 'Baby gift set', 'baby-gift-set', 249900, null, 3, 'active');

insert into c_template.campaigns (platform, campaign_id, name, status, utm_campaign, coupon_code) values
  ('meta', 'm1', 'AC blankets, summer prospecting', 'ACTIVE', 'ac_blankets', null),
  ('google', 'g1', 'Shopping: bed cover sets', 'ENABLED', 'shopping', null),
  ('whatsapp', 'wa1', 'Abandoned checkout', 'ACTIVE', null, 'COMEBACK10');

insert into c_template.orders (order_id, created_at, total_paise, discount_paise, financial_status, cancelled_at) values
  ('o1', '2026-11-02T06:00:00Z', 1200000, 0, 'paid', null),
  ('o2', '2026-11-03T06:00:00Z', 180000, 0, 'paid', null),
  ('o3', '2026-11-04T06:00:00Z', 150000, 10000, 'paid', null),
  ('o4', '2026-11-05T06:00:00Z', 200000, 0, 'paid', null),
  ('o5', '2026-11-06T06:00:00Z', 100000, 0, 'paid', null),
  ('o6', '2026-11-07T06:00:00Z', 999900, 0, 'voided', '2026-11-07T08:00:00Z'),
  ('o7', '2026-10-31T20:00:00Z', 50000, 0, 'paid', null),
  ('o8', '2026-11-30T19:00:00Z', 70000, 0, 'paid', null),
  ('o9', '2026-11-10T06:00:00Z', 240000, 0, 'refunded', null),
  ('o10', '2026-08-15T06:00:00Z', 90000, 0, 'paid', null);

insert into c_template.order_lines (order_id, line_no, product_id, qty, price_paise, refunded_qty) values
  ('o1', 1, 'p1', 1, 1200000, 0),
  ('o2', 1, 'p2', 1, 180000, 0),
  ('o3', 1, 'p2', 1, 160000, 0),
  ('o4', 1, 'p3', 1, 200000, 0),
  ('o5', 1, 'p2', 1, 100000, 0),
  ('o6', 1, 'p1', 1, 999900, 0),
  ('o7', 1, 'p2', 1, 50000, 0),
  ('o8', 1, 'p2', 1, 70000, 0),
  ('o9', 1, 'p3', 1, 240000, 1),
  ('o10', 1, 'p1', 1, 90000, 0);

insert into c_template.order_attribution (order_id, channel, platform, campaign_id, method, landing_source) values
  ('o1', 'meta_ads', 'meta', 'm1', 'utm', 'social'),
  ('o2', 'google_ads', 'google', 'g1', 'utm', 'organic'),
  ('o3', 'whatsapp', 'whatsapp', 'wa1', 'coupon', 'whatsapp'),
  ('o4', null, 'meta', null, 'none', 'direct'),
  ('o5', null, null, null, 'none', 'organic'),
  ('o6', 'meta_ads', 'meta', 'm1', 'utm', 'social'),
  ('o7', null, null, null, 'none', 'direct'),
  ('o8', null, null, null, 'none', 'direct');

insert into c_template.ad_daily (platform, campaign_id, ad_id, date, spend_paise, impressions, reach, clicks, platform_orders, platform_revenue_paise, impression_share_lost_budget) values
  ('meta', 'm1', 'a1', '2026-11-02', 300000, 10000, 8000, 200, 3, 2500000, null),
  ('google', 'g1', 'b1', '2026-11-03', 100000, 5000, null, 100, 1.5, 300000, 0.22),
  ('meta', 'm1', 'a1', '2026-10-31', 90000, 3000, 2500, 60, 1, 400000, null);

insert into c_template.social_posts (post_id, channel, scheduled_at, published_at, reach, clicks) values
  ('s1', 'instagram', '2026-11-10T04:00:00Z', '2026-11-10T04:00:00Z', 1200, 30),
  ('s2', 'instagram', '2026-10-31T18:00:00Z', '2026-10-31T18:00:00Z', 900, 20),
  ('s3', 'instagram', '2026-12-02T04:00:00Z', null, null, null);

insert into c_template.messaging_daily (channel, campaign_ref, date, sent, delivered, opened, clicked, orders, revenue_paise, cost_paise) values
  ('whatsapp', 'wa1', '2026-11-04', 500, 480, null, 60, 1, 150000, 40000);

insert into c_template.contacts (contact_key, email_opt_in, wa_opt_in, consent_at, city) values
  (repeat('a', 64), true, false, '2026-11-05T06:00:00Z', 'Pune'),
  (repeat('b', 64), false, false, '2026-11-06T06:00:00Z', 'Delhi'),
  (repeat('c', 64), true, true, '2026-10-05T06:00:00Z', 'Mumbai');

insert into c_template.creatives (platform, creative_id, name, format, channel) values
  ('meta', 'cr1', 'Gifting reel v2', 'Video', 'meta_ads'),
  ('meta', 'cr2', 'Paused static', 'Image', 'meta_ads');

insert into c_template.creative_daily (platform, creative_id, date, spend_paise, impressions, clicks, ctr) values
  ('meta', 'cr1', '2026-11-10', 10000, 1000, 20, 0.02),
  ('meta', 'cr1', '2026-11-17', 10000, 1000, 15, 0.015),
  ('meta', 'cr1', '2026-11-24', 10000, 1000, 10, 0.01);

insert into c_template.segments (segment_id, name, size, email_reachable, wa_reachable, flows) values
  ('repeat', 'Repeat buyers', 1380, 1120, 890, '{winter_throws}'),
  ('baby', 'Baby product buyers', 2960, 2240, 1180, '{}');
