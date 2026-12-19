# ESCI external check: preregistration

Written before any prediction is run. No tuning, label leakage, or performance claims.

## Baseline

Spot baseline is tag `spot-pre-esci-v1` at `3a2500a`. It stays unchanged.

## Data

- Source: Amazon ESCI, `amazon-science/esci-data`, commit `7916cdf6ab75a462e77f20ab40428a10923998d5`.
- Use the official Git LFS media. Inputs are `examples` and `products` parquet, which contain both splits.
- Filter to `train` split, US locale, `large_version` only, before any sampling.
- Not used: test split, Home Depot, sealed access.

## Sample

- Hash seed: `spot-esci-v1`. Rows are ordered by hash, then taken greedily.
- Constraints: no duplicate query ids, no duplicate casefolded queries, no duplicate product ids.
- Queries are whitespace normalized, nonempty, at most 200 characters. Titles are at most 400 characters.
- Take 125 each of E, S, C, I (500 total).
- Blinded samples are stored separately from labels.

## Case construction

One product shop per row.

- Fact: "This shop sells only the product shown in its ad and on its product page."
- Ad headline and page title: the normalized product title, verbatim, treated as untrusted. All other copy is blank.
- Synthetic `asOf` 2026-01-01, 7-day cycle. 30 days, one click, $1 spend, zero leads.

## Arms

1. `dictionaryBaseline`, unchanged. Generic fact disadvantage.
2. `overlap`. Keep if at least 50% of unique lowercased letter/digit query tokens appear in the title. Otherwise exclude. An empty token set gives investigate.
3. `llm` raw.
4. Spot guided, before review.
5. Spot final.

## Run

Single pass. Temperature 0. Model `deepseek/deepseek-v4.1-flash`. Cost cap $1. Concurrency 8.

## Metrics

Primary:

- E false exclusion rate.
- I recall.
- E→keep and I→exclude strict accuracy, over the full denominator.
- Wilson 95% intervals for each proportion.
- Coverage.
- Paired gains and losses between arms.

S and C are descriptive only.

## Limitations

- Possible pretraining contamination from public ESCI data.
- No guarantees.
- Title-only proxy for relevance.
- Forced single-SKU shops.
- Results do not map to real blocks.

## Reproduce

Amazon ESCI stands for Exact, Substitute, Complement, Irrelevant. Keep all data, samples, labels, and predictions in a private directory outside the repo. Never commit raw rows.

### 1. Acquire pinned source files

The parquet files are Git LFS objects, so use the media host with the pinned commit. Each file's sha256 is checked by `sample.py` and must match.

```sh
D=/path/to/private/esci   # outside the repo
SHA=7916cdf6ab75a462e77f20ab40428a10923998d5
mkdir -p "$D/source" "$D/out"
for f in examples products; do
  curl -fL -o "$D/source/shopping_queries_dataset_$f.parquet" \
    "https://media.githubusercontent.com/media/amazon-science/esci-data/$SHA/shopping_queries_dataset/shopping_queries_dataset_$f.parquet"
done
```

### 2. Sample

```sh
python3 -m venv "$D/venv"
"$D/venv/bin/pip" install -r eval/esci/requirements.txt
"$D/venv/bin/python" eval/esci/sample.py --source-dir "$D/source" --output-dir "$D/out"
shasum -a 256 "$D/out/samples.jsonl" "$D/out/labels.jsonl"
```

Expected sha256, independently checked:

- `samples.jsonl`: `4232ffdb07603262b2c40e75b6bb1665e382a39d8838eec3fd4603a5aad7bae2`
- `labels.jsonl`: `252940327342d93d99f0ff786955d26c443abf2c8f26db666a4604e756284d34`

The sampler refuses to overwrite existing output.

### 3. Run and score

```sh
npx tsx eval/esci/run.ts --samples "$D/out/samples.jsonl" --predictions "$D/predictions.jsonl" --live --cost-cap 1 --concurrency 8
npx tsx eval/esci/score.ts --labels "$D/out/labels.jsonl" --predictions "$D/predictions.jsonl" --out "$D/score.json"
```

`--live` is paid and sends each query and product title to the model provider. Do not share raw rows, predictions, or labels.

### Scoring rules, declared in advance

- Only E and I are scored as actions: E should be keep, I should be exclude.
- S and C are descriptive only and are not scored as actions.
- Coverage is the share of the 250 E and I rows where an arm returns a keep or exclude decision. S and C rows are excluded from coverage. Any other output counts as not covered, and this was declared before any run.
- Denominators include failures, errors, and uncovered rows, which count as misses. E false-exclusion rate uses 125 E rows. I recall uses 125 I rows. E→keep and I→exclude strict accuracy uses all 250 E and I rows.
- Paired gains and losses are computed on the E and I rows only, comparing Spot final vs raw `llm`, and Spot final vs Spot guided.
