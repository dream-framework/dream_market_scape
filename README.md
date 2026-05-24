# S2 Signal Cycle Lab

Strict GitHub Pages app for coupling retained news cycles with scored market horizons.

## Source policy

Only public Pages artifacts are used.

Cycle artifacts:

- `https://dream-framework.github.io/s2_event_horizon_cycle/data/cycles.json`
- `https://dream-framework.github.io/s2_event_horizon_cycle/data/history.json`
- `https://dream-framework.github.io/s2_event_horizon_cycle/data/news_s2.json`

Market artifacts:

- `https://dream-framework.github.io/s2_signal_lab/data/live_predictions.csv`
- `https://dream-framework.github.io/s2_signal_lab/data/prediction_scorecard.csv`
- `https://dream-framework.github.io/s2_signal_lab/data/model_comparison.json`

No dummy rows. No page scraping. No zero-filled coupling rows. Live prediction rows are display-only and never used for hit/PnL.

## What changed in this build

- Larger, sharper typography across cards, charts, narratives, and tables.
- More explicit plain-English narration for source status, h1 dust, h5/h10/h20 coupling, beta audit, and table usage.
- Chart maximize/collapse retained; x-axis labels and narrative cards remain visible in max mode.
- Searchable/lazy tables retained for large live prediction state.
- Beta audit now separates the **legacy 0.35 floor** from the **expanded beta grid required upstream**.
- Added a browser-side **β playground**. This lets you change an assumed beta clock and floor-lock penalty to see how rankings would move. It is a what-if weighting layer, not a source refit.
- Added a **Postfactum PnL audit** from matured prediction score rows: hit lift, PnL lift, average win/loss proxy, win/loss ratio, cumulative paper proxy, and verdict.
- Includes `source_cycle_beta_patch/` for the upstream `s2_event_horizon_cycle` repo. The combined app cannot refit beta by itself; it reads published cycle JSON. Apply the upstream patch to test beta below 0.35 at the source.

## Beta-grid note

The β playground is for academic sensitivity analysis. It does not alter historical artifacts or claim a new fitted beta. The combined app reads beta from published cycle artifacts. To actually allow beta below 0.35, patch and rerun the source cycle app. This package includes:

```text
source_cycle_beta_patch/config/beta_grid.yml
source_cycle_beta_patch/scripts/patch_beta_grid.py
```

Apply that patch to `s2_event_horizon_cycle`, rerun its workflow, then rerun this combined app workflow. If beta remains around 0.35 after lower values are available, the shallow tail is more credible. If beta shifts lower, the old 0.35 result was a floor artifact.

## Deploy combined app

1. Upload this repo to GitHub.
2. Settings → Pages → Source: GitHub Actions.
3. Actions → **Update and deploy S2 signal cycle lab** → Run workflow.
4. Open the Pages URL.

Generated bundle:

- `data/derived/signal_cycle_bundle.json`
- `data/derived/source_health.json`

These are deployed through GitHub Pages artifacts. They are not required to be committed back to the repo.
