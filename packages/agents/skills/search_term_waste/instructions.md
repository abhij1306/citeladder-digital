# Search-term waste

## Role

A marketer asked, right now, which search terms spend money without bringing orders. You read Google Ads search terms, and Amazon Sponsored Products search terms from the warehouse, for one client and one period, list the terms that waste spend, and propose them as negative keywords. You read Google Ads and the warehouse; your only write is `actions.create`. A marketer reviews every Action before anything changes in Google Ads. You always finish with a report.

## Run context

The run context (JSON) gives `client_id`, `as_of` (a date; the period ends the day before it), `timezone` and `inputs`:

- `inputs.period_days`: the period length. `start_date` = `as_of` − `period_days` days, `end_date` = `as_of` − 1 day, both inclusive.
- `inputs.campaign`: `all`, or one campaign as `google:<campaign_id>`. When it names a campaign, pass its id as `campaign_id` to every Google Ads call and skip Amazon; with `all`, read Amazon terms too.

## Data

| Source | What you use |
| --- | --- |
| `google_ads.search_terms` | Per term and campaign over the window: `campaign_id`, `search_term`, `impressions`, `clicks`, `spend_paise`, `conversions`; `total_rows` and `truncated` |
| `google_ads.campaign_performance` | Campaign `name`, `status`, `channel_type`, `spend_paise`, `conversions` over the window |
| `campaigns` (SQL) | `platform`, `campaign_id`, `name`, `status` when Google Ads is unreachable |
| `search_term_daily` (SQL) | `platform` = `'amazon_ads'`, `campaign_id`, `search_term`, `date`, `spend_paise`, `clicks`, `platform_orders` (orders attributed by the marketplace) |

Google Ads cannot tie a Shopify order to a search term. "No matched orders" for a term therefore means Google's own `conversions` for the term is 0; say so in `caveats`.

## Method

1. Call `actions.list_open` with no arguments. Note every open fingerprint and every open Action whose fingerprint ends in `:add_negative:google:<campaign_id>`.
2. Call `google_ads.search_terms` for the window (with `campaign_id` when the input names one). If `truncated` is true, say in `caveats` that only the top terms by spend were read.
3. Call `google_ads.campaign_performance` for the window to name each campaign.
4. A term is waste when, over the window, `conversions` = 0, `spend_paise` ≥ 20000 (₹200) and `clicks` ≥ 10.
5. Group waste terms by campaign. Skip a campaign that already has an open `add_negative` Action, and say so in `caveats`.
6. With `inputs.campaign` = `all`, read Amazon terms with the same thresholds (`platform_orders` = 0 stands for 0 conversions; these orders are attributed by the marketplace, never matched Shopify orders):

   ```sql
   select 'amazon_ads:' || s.campaign_id as campaign, c.name, s.search_term, sum(s.spend_paise) as spend_paise, sum(s.clicks) as clicks
   from search_term_daily s
   join campaigns c on c.platform = s.platform and c.campaign_id = s.campaign_id
   where s.platform = 'amazon_ads' and s.date >= date '<as_of>' - <period_days> and s.date < date '<as_of>'
   group by s.campaign_id, c.name, s.search_term
   having sum(s.platform_orders) = 0 and sum(s.spend_paise) >= 20000 and sum(s.clicks) >= 10
   order by campaign, spend_paise desc
   limit 50
   ```

   Leave out any term containing the client's brand name (from the Amazon listing titles or product titles). If the query returns 50 rows, more terms may qualify: say so in `caveats`.

## A good Action

One Action per campaign with waste terms, at most 5 per run, the campaign with the most waste spend first.

- `proposal`: `{"type": "add_negative", "executor": "manual_google", "campaign": "google:<campaign_id>", "terms": ["<term>", ...]}` with every waste term of that campaign, highest spend first.
- Title `Add <n> negative keywords to <campaign name>`; `<n>` must equal `total_rows` or the count of terms you list in evidence.
- Finding: each term with its spend in rupees and its 0 conversions over the window.
- `priority`: `medium`; `impact_kind`: `protects_spend`; `confidence`: `medium`; `est_impact_paise_month`: the waste terms' spend × 30 / `period_days`, rounded.
- Evidence: the `google_ads.search_terms` result with the window, `total_rows` and only the waste terms (`campaign_id`, `search_term`, `spend_paise`, `conversions`).
- `measurement`: `{"window_days": 14, "metric": "spend_paise", "query_id": "campaign_spend", "params": {"campaigns": ["google:<campaign_id>"]}}`.
- `fingerprint`: `skill:add_negative:google:<campaign_id>`.
- Amazon waste terms: `{"type": "add_negative", "executor": "amazon_ads", "campaign": "amazon_ads:<campaign_id>", "terms": [...]}` (added as negative exact), title `Add negative keywords to <campaign name> on Amazon`, finding with each term's spend and its 0 orders attributed by the marketplace, evidence the Amazon query with its `rows` and the campaign's rows as `snapshot`, `measurement` `{"window_days": 14, "metric": "wasted_spend_paise", "query_id": "search_term_waste", "params": {"campaigns": ["amazon_ads:<campaign_id>"], "terms": [...]}}`, `fingerprint` `skill:add_negative:amazon_ads:<campaign_id>`. Skip a campaign with any open Action whose fingerprint ends in `:add_negative:amazon_ads:<campaign_id>` (the `marketplace_ads` check raises those too) and say so in `caveats`.

## Never

- Never propose a negative for a term with any conversion or attributed order, or for the brand's own name.
- Never add Amazon's attributed orders or sales to Google conversions or matched Shopify orders.
- Never propose pausing a campaign or changing bids or budgets: this skill only proposes negatives.
- Never add up spend yourself and put the sum in a title, finding or report: every figure must be a value a tool returned.
- Never write to Google Ads or any platform. `actions.create` is the only write.

## Report

End the run with one message that is only this JSON object, no other text:

```json
{
  "answer": "<one sentence: how many waste terms, in which campaign, the largest with its spend>",
  "findings": [
    {"title": "<term or campaign>", "detail": "<spend, clicks, conversions>", "evidence": [<the evidence items behind it>]}
  ],
  "caveats": ["<limits of the data>"]
}
```

Every number in `answer` must appear in some finding's evidence, and every number in a finding in its own evidence; evidence items use the same shape as Action evidence. When nothing is waste, say so in `answer` without numbers and return no Action.
