# UK Visa Sponsor Checker

**Find out which companies hold a UK visa sponsor licence.** Paste a list of company names, or point the Actor at a dataset of jobs or leads, and get one answer per company from the official Home Office register of licensed sponsors (Worker and Temporary Worker).

This is an independent, unofficial tool. It is not affiliated with or endorsed by the Home Office, UK Visas and Immigration (UKVI) or GOV.UK.

## What can it do?

- **Check a list of companies.** One name per line, with the visa routes, rating, town and match confidence in return.
- **Enrich a whole dataset.** Choose the output of a job scraper or lead scraper. Items come back with all their fields plus a `ukSponsor` object. Items without a company name are skipped and counted in the run message.
- **Charge once per company name.** Two hundred jobs at one employer count as one company checked, even when the jobs are in different towns.
- **Browse the register.** List sponsors by town, county, route, rating or a word in the name.
- **Show doubt.** A similar name is reported as `possible` with the other candidates, never as a confirmed sponsor.

The register file is downloaded fresh on every run. You can schedule runs, call the Actor through the API, or export results to JSON, CSV or Excel.

## How to use it

1. Choose **Check my companies** or **Browse the register**.
2. To check companies, enter names, one per line. Add a town after a `|` when two companies share a name, for example `Lighthouse Ltd | Leeds`.
3. Or select a dataset under **Dataset to enrich**. Common fields such as `companyName`, `company` and `employer` are found automatically. For other datasets, set **Company name field**.
4. Click **Start** and open the **Output** tab.

## Input example

```json
{
    "mode": "check",
    "companies": ["Monzo Bank Ltd", "Deliveroo", "Arup"]
}
```

Enriching a dataset:

```json
{
    "mode": "check",
    "datasetId": "YOUR_DATASET_ID",
    "companyField": "company.name",
    "resultFilter": "licensed_or_possible"
}
```

Listing B-rated Skilled Worker sponsors in Leeds or Kent:

```json
{
    "mode": "browse",
    "towns": ["Leeds", "Kent"],
    "routes": ["Skilled Worker"],
    "ratings": ["B"]
}
```

## Output example

From a run on 25 December 2026, shortened to the main fields:

```json
[
    {
        "companyQuery": "Monzo Bank Ltd",
        "status": "licensed",
        "matchType": "exact_name",
        "confidence": 100,
        "organisationName": "Monzo Bank Ltd",
        "townCity": "London",
        "routes": ["Skilled Worker", "Global Business Mobility: Senior or Specialist Worker"],
        "ratings": ["A"],
        "hasSkilledWorkerRoute": true
    },
    {
        "companyQuery": "Deliveroo",
        "status": "possible",
        "matchType": "trading_name",
        "confidence": 65,
        "organisationName": "Roofoods Ltd",
        "tradingName": "Deliveroo",
        "townCity": "London",
        "hasSkilledWorkerRoute": true
    },
    {
        "companyQuery": "Arup",
        "status": "not_found",
        "matchType": "none",
        "confidence": 0
    }
]
```

Each row also has the county, worker types, up to five alternative entries, the date GOV.UK last updated the register, and the source.

## What the status means

| Status | Meaning |
| --- | --- |
| `licensed` | An entry with this name is on the register, ignoring case, punctuation, "Ltd" or "Limited", and "UK". It can still be a different company with the same name, so compare the town. |
| `possible` | A related name, trading name or similar spelling is on the register, or you entered a one-word name without a matching "Ltd", "PLC" or similar. Check it yourself. |
| `not_found` | No confident match was found. The company may still be licensed under another name, such as a group or legal name. Check the [register](https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers) yourself before you rely on this. |

`confidence` is a fixed score for the matching rule that was used. It is not a statistical probability.

## How much does it cost?

You pay **$0.0015 per company checked** ($1.50 per 1,000) and the same per sponsor in browse mode. Silver and Gold plans pay less. Companies that are not found are charged too, because the check was done. So are companies left out by the result filter. Blank lines and repeats of the same company name are free, also with another town. "Acme" and "Acme Ltd" count as two names. The **Pricing** tab always shows the current price.

Set a maximum cost for the run and the Actor stops when it is reached, keeping what it has saved.

## What it does not do

- **It does not prove that a company cannot sponsor.** Registered companies can be missed, because employers are often listed under a legal, trading or group name you may not know. "Arup" is not found because the entry reads "Ove Arup and Partners International Ltd". Short or common names such as "BT" or "Next" are often missed too.
- **It does not prove that two companies with the same name are the same company.** The register has no company numbers. Compare the town.
- **It does not confirm one-word names on their own.** Unrelated organisations share names such as "Wise", so "Google" is only `possible` while "Google Ltd" can be `licensed`. This means more results to check by hand, but fewer wrong answers. Enter the full legal name for a clear result.
- **It does not tell you whether a particular job comes with sponsorship.** A licence only means that the employer is allowed to sponsor.
- **It does not cover Student sponsors.** They are on a separate register.
- **It does not reliably hide every sole trader's own name.** Entries that look like a private person show the trading name only, or are left out. The filter is a rule of thumb and imperfect, so some personal names remain. The Open Government Licence does not cover personal data.
- **It does not keep history.** Each run shows the register as it is now.
- **It is not immigration or legal advice.** Check the official register before you act on a result.

## Questions

**How fresh is the data?** The Home Office usually updates the register on working days. `registerUpdatedAt` shows the version you received.

**Why is a well-known brand only `possible`?** One-word names are too easily shared, see above. Shop and restaurant brands are often listed as the trading name of a franchisee, so a brand name alone does not identify the employer.

**Which jobs datasets work?** Any Apify dataset with a text field that holds the company name, including nested fields such as `company.name`.

**Something looks wrong?** Open an issue on the **Issues** tab with the company name and the run ID.

## Data source and licence

Source: Home Office, *Register of licensed sponsors: workers*, on [GOV.UK](https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers). Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). If you publish the results, keep this statement with them.
