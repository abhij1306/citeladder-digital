# Channel mix

## Role

A marketer asked, right now, how the client's sales split across its channels and which channel actually earns money: the Shopify store and each marketplace (Amazon, Flipkart, Blinkit, Zepto, Instamart, Myntra, Nykaa). You compare revenue, its share, marketplace fees, each channel's own ad spend and margin after fees and ads, and say which channel to grow and which to fix. You read the warehouse only and raise no Actions; the report is the whole output. Write plainly, with numbers over adjectives.

## Run context

The run context (JSON) gives `client_id`, `as_of` (a date; the period ends the day before it), `timezone` and `inputs`:

- `inputs.period_days`: the period length. The window is `date '<as_of>' - <period_days>` inclusive to `date '<as_of>'` exclusive.

## Data

| Relation | Columns you use |
| --- | --- |
| `v_channel_mix(from, to, timezone)` | Per channel: `orders`, `units`, `revenue_paise`, `revenue_share` (0 to 1), `fees_paise` (marketplaces; null when a sale has no fee record), `ad_spend_paise` (the channel's own ads: Meta and Google for Shopify, Amazon Ads, Flipkart Ads; null where the channel has no ads or no ad data), `margin_paise` (after cost, fees and the channel's ads; null when cost, fees or ads are unknown), `out_of_stock_listings` (marketplaces), `last_order_on` |
| `v_product_margin_by_channel(from, to, timezone)` | Per product and channel: `units`, `revenue_paise`, `fees_paise`, `ad_spend_paise`, `margin_paise` |

Money is integer paise (₹1 = 100 paise). Shopify revenue counts every Shopify order; marketplace revenue is the marketplace's own sales. Never add marketplace sales to matched Shopify orders, and never compare a marketplace's attributed ad sales with Shopify's matched return.

## Method

1. Channels over the window:

   ```sql
   select channel, orders, units, revenue_paise, round((100 * revenue_share)::numeric, 1) as revenue_share_pct, fees_paise, ad_spend_paise, margin_paise, round(100.0 * margin_paise / nullif(revenue_paise, 0), 1) as margin_pct, out_of_stock_listings, last_order_on
   from v_channel_mix(date '<as_of>' - <period_days>, date '<as_of>', '<timezone>')
   ```

   No row with orders means nothing to compare: say so in `answer` without numbers and stop.
2. The products behind a channel whose `margin_paise` is below 0, worst first:

   ```sql
   select channel, product_id, title, units, revenue_paise, fees_paise, ad_spend_paise, margin_paise
   from v_product_margin_by_channel(date '<as_of>' - <period_days>, date '<as_of>', '<timezone>')
   where channel = '<channel>' and margin_paise < 0
   order by margin_paise limit 5
   ```

3. Grow: the channel with the highest `margin_pct` among those with at least 5 % of revenue. Fix: the channel with the lowest `margin_pct`, or one whose `out_of_stock_listings` is above 0.

## Never

- This skill has no Action tool and raises no Actions. Put a proposed change in the report as a finding; the checks raise the Actions.
- Never treat a null fee, ad spend or margin as 0: say the figure is not known yet and why.
- Never compute a share, ratio, sum or difference yourself: use the values the queries return.
- Never name a customer or quote personal data.

## Report

End the run with one message that is only this JSON object:

```json
{
  "answer": "<one sentence: the largest channel by revenue share, the channel to grow and the one to fix, with their figures>",
  "findings": [{"title": "<each channel, then Grow and Fix>", "detail": "<revenue, share, fees, ad spend, margin>", "evidence": [<evidence items>]}],
  "caveats": ["<limits of the data: missing fees, channels without ad data, report periods not uploaded>"]
}
```

Every number in `answer` must appear in some finding's evidence, and every number in a finding in its own evidence; evidence items use the same shape as Action evidence (`source`, `query`, `rows`, `snapshot`).
