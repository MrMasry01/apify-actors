# UK Public Tenders & Contract Awards (Unofficial)

**Find UK public contracts to bid on and see who won what.** This Actor reads notices from Find a Tender and Contracts Finder, the two UK government notice services, and returns them as clean rows for a spreadsheet, a CRM or an alert.

This is an independent, unofficial tool. It is not affiliated with or endorsed by the Cabinet Office, Find a Tender, Contracts Finder or GOV.UK.

## What can it do?

- **Search tenders and awards in one place.** Filter by keyword, CPV code, buyer, region, value, notice type and publication date.
- **Return one row per award.** Buyers often announce the same award two or three times: as a transparency notice, an award notice and a contract details notice. The newest one in your time window is returned.
- **Filter awards by contract end date.** This is a second feature with limits: a default run mostly returns contracts that were just signed. See "Finding contracts that come up for renewal" below.
- **Contact fields are not returned.** Rules also cut contact details out of titles and descriptions, but names that the buyer typed there can remain. Supplier names that may belong to a private person are left blank and counted.

## How to use it

1. Choose the **notice types**. Tenders are the default.
2. Add **keywords** or **CPV codes**, and a region or value range if you like.
3. Choose how many days back to look, or set exact dates.
4. Click **Start** and open the **Output** tab.

For a daily feed, create a schedule with **Published in the last days** set to 1 and **Whole days only** switched on. Each run then covers the whole previous UK calendar day. A notice that the buyer changes on a later day is returned again on that day.

## Finding contracts that come up for renewal

A run with the default dates mostly returns contracts that were just signed, also when you filter by contract end date. To find contracts that are coming up for renewal:

1. Choose **Contract awards** as the notice type.
2. Set **Published from** and **Published to** to the period when the old contract was awarded, often years back. One run covers at most 92 days, so several years take several runs.
3. Set **Contract ends from** and **Contract ends to** to the period you are interested in.

Older Find a Tender award notices often carry no end date, and notices without one are left out by this filter. In our own samples, none of the Find a Tender award notices from two days in 2024 had an end date, about two in three did on a day in June 2025, and most (937 of 1,067) did on three days in December 2026. On one of those 2024 days, all 357 Contracts Finder awards had one. For older periods, Contracts Finder alone is therefore the better choice under **Services**.

## Input examples

Open IT tenders in London or the South East, worth at least £50,000:

```json
{
    "noticeTypes": ["tender"],
    "openOnly": true,
    "cpvCodes": ["72000000"],
    "regions": ["London", "South East"],
    "minValue": 50000
}
```

Cleaning contracts awarded in early 2024 that end in 2027:

```json
{
    "noticeTypes": ["award"],
    "keywords": ["clean*"],
    "publishedFrom": "2024-01-01",
    "publishedTo": "2024-03-31",
    "contractEndsFrom": "2027-01-01",
    "contractEndsTo": "2027-12-31",
    "sources": ["contractsFinder"]
}
```

## Output example

From a run on 25 December 2026, shortened to the main fields:

```json
{
    "noticeId": "122416-2026",
    "source": "Find a Tender",
    "noticeType": "award",
    "noticeTypeDetail": "Contract award notice",
    "status": "awarded",
    "title": "HYBRID MAIL OFFSITE SOLUTION",
    "buyerName": "Watford Borough Council",
    "cpvCodes": ["64110000"],
    "regions": ["East of England"],
    "value": 362664.48,
    "currency": "GBP",
    "valueBasis": "awarded",
    "publishedAt": "2026-12-24T17:44:55Z",
    "awardDate": "2026-08-03",
    "contractEnd": "2032-08-31",
    "supplierNames": ["CFH Docmail Ltd"],
    "url": "https://www.find-tender.service.gov.uk/Notice/122416-2026",
    "alsoPublishedAt": ["https://www.contractsfinder.service.gov.uk/Notice/d0be86cf-989d-4af9-8898-2e3c266e9bf5"]
}
```

Rows also hold a description of up to 800 characters, deadline, contract start, latest end with extensions, Companies House numbers given in the notice, suitability for small businesses, procedure and process number. The **Run report** shows how many notices were read, left out and saved.

## How much does it cost?

You pay **$3.00 per 1,000 notices saved** ($0.003 each). Notices that do not match your filters are not charged. A run that saves no notices, for example because nothing matched or the input was wrong, is not charged for notices. If the **Pricing** tab lists Apify's standard start event, that small fee per run still applies. The **Pricing** tab always shows the current price.

Set **Maximum notices** or a maximum cost for the run, and the Actor stops there. If more notices matched, the run message says how many.

## How repeated notices are handled

- **Several versions on one service.** For tenders and planning notices, the newest version of the same procurement is kept. For awards, the newest notice with the same award number is kept. If the newest version no longer matches your filters, no older version is returned.
- **The same notice on both services.** Two notices are merged when type, title and buyer are the same, for awards also the winners, ignoring case and punctuation, and when there is only one candidate on each side. The Find a Tender row is kept, its empty fields are filled from the other copy, and `alsoPublishedAt` holds the second link. Copies with a different title stay separate rows.
- **Contract changes, performance notices and dynamic market updates** are never merged, because each one is an event of its own.
- **Between runs** nothing is remembered. If two runs cover the same days, you get and pay for the same notices twice. There is no "only new since my last run" option. Use the whole-days schedule above instead.

## What to know before you rely on it

- **The filters work on what buyers typed.** Notices without a value, region or contract end date are left out when you filter by that field, and the run message says how many. You can keep notices without a value.
- **Contract end dates come from the notices published in your time window.** The Actor does not look up every contract that is running today, and a contract that ends is not always tendered again. The end date does not count possible extensions; those are in `contractEndWithExtensions` when the notice gives them.
- **Values need care.** Different lots are added up. When several awards share one lot, only the highest value counts, because buyers often repeat a shared total. Values of £1 or less are treated as empty. A framework value is usually a ceiling. Other currencies are not converted. `valueIncludesVat` is true when only an amount with VAT was given.
- **Regions can be approximate.** `regionSource` shows whether the region was stated, worked out from a postcode, or is just the buyer's own region.
- **`status` is worked out from the notice** at the start of the run. Check deadlines and documents on the official notice before you bid.
- **Some notices are not covered.** Notices published only on other portals, such as Public Contracts Scotland, Sell2Wales or eTendersNI, are missing. Attachments are not read.
- **Removing personal data works by rules and is not perfect.** Sentences with an email address, phone number or a cue such as "contact" followed by a name are cut from descriptions, and so is a line of only two or three capitalised words next to such a line. That can also remove a short heading. Names that the buyer typed into a title or description without such a cue can remain. Business names that contain a person's name, such as "Jane Smith Taxis" or "Jane Smith Ltd", are shown. A supplier without "Ltd" or a trade word in its name is left blank, because it could be a private person. In one three-day test this blanked about 1 in 22 supplier mentions, and most of those were real organisations, so some rows show no supplier. Follow the link to see them. Buyer names are shown as published. The Open Government Licence does not cover personal data.
- **Longer periods take longer.** This Actor searches both services by date and reads every notice in the period. Contracts Finder can also be filtered by stage (tender or award), but the Actor does not use that. Both services ask for pauses of about two minutes after a number of requests. In tests in December 2026, 7 days took about a minute when no pause was needed and 14 days about 4 minutes. A test over 30 days was still reading after 15 minutes. Set the run timeout high enough. One run covers at most 92 days.
- **If a service fails or the run is about to time out,** the notices found so far are saved and charged, and the run message starts with INCOMPLETE.

## Questions

**Which CPV codes match?** Trailing zeros are ignored, so `72000000` finds every code that starts with 72. `72` does the same.

**Why is a supplier name missing?** See `suppliersWithheld`. The number of names left out for privacy is shown there. In our test, most of them were real organisations whose name does not show that they are one.

**Something looks wrong?** Open an issue on the **Issues** tab with the notice number and the run ID.

## Data source and licence

Sources: [Find a Tender](https://www.find-tender.service.gov.uk/) and [Contracts Finder](https://www.contractsfinder.service.gov.uk/), published by the Cabinet Office. Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Keep this statement with the data if you publish it.
