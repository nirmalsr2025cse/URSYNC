#!/usr/bin/env python3
"""
Trains the models behind the two tabs of the Conflict Details page.

  Conflict tab    -> is_conflict, conflict_type, severity, risk_score,
                     traffic_delay_impact, construction_delay_impact
  AI Suggest tab  -> recommended_resolution, delayed_project, recommended_delay_days

Inputs are the pair features only (never the labels). At prediction time build the
same features for any two tenders with derive() from generate_dataset.py, and for
3+ tenders score every pair.

Run:  python train_model.py
"""
import joblib
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor
from sklearn.metrics import accuracy_score, f1_score, mean_absolute_error, r2_score

CSV = "datasets/tender_conflict_dataset.csv"

FEATURES = [
    "distance_km", "same_district", "same_taluk", "same_location", "same_department",
    "same_category", "category_conflict_score", "start_gap_days", "a_minus_b_start_days", "overlap_days",
    "overlap_ratio", "value_ratio", "combined_value", "road_block_count",
    "excavation_count", "heavy_count", "either_cancelled",
]
# the pair-level duration and timing features the AI Suggest tab also needs
EXTRA_FOR_SUGGEST = ["a_duration", "b_duration", "a_estimatedValue", "b_estimatedValue"]

CLASSIFIERS = ["is_conflict", "conflict_type", "severity", "traffic_delay_impact",
               "construction_delay_impact", "recommended_resolution", "delayed_project"]
REGRESSORS = ["risk_score", "recommended_delay_days"]


def main():
    df = pd.read_csv(CSV, keep_default_na=False)
    X_cols = FEATURES + EXTRA_FOR_SUGGEST
    train, val, test = (df[df.split == s] for s in ("train", "validation", "test"))

    bundle = {"features": X_cols, "models": {}}
    print(f"{'target':32s} {'metric':>10s}  validation   test")
    for t in CLASSIFIERS:
        m = HistGradientBoostingClassifier(max_iter=200, random_state=0)
        m.fit(train[X_cols], train[t])
        va = accuracy_score(val[t], m.predict(val[X_cols]))
        te = accuracy_score(test[t], m.predict(test[X_cols]))
        f1 = f1_score(test[t], m.predict(test[X_cols]), average="macro")
        print(f"{t:32s} {'accuracy':>10s}  {va:9.4f}  {te:7.4f}   (macro-F1 {f1:.4f})")
        bundle["models"][t] = m
    for t in REGRESSORS:
        m = HistGradientBoostingRegressor(max_iter=300, random_state=0)
        m.fit(train[X_cols], train[t])
        pv, pt = m.predict(val[X_cols]), m.predict(test[X_cols])
        print(f"{t:32s} {'R2 / MAE':>10s}  {r2_score(val[t], pv):9.4f}  {r2_score(test[t], pt):7.4f}   (test MAE {mean_absolute_error(test[t], pt):.3f})")
        bundle["models"][t] = m

    joblib.dump(bundle, "tender_conflict_models.joblib")
    print("saved tender_conflict_models.joblib")


if __name__ == "__main__":
    main()