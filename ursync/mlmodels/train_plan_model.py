# mlmodels/train_plan_model.py
"""
Model 2: AI Plan Recommendation & Scoring Regressor
---------------------------------------------------
Trains an optimized GradientBoostingRegressor on plan_recommendation_dataset.csv.
Evaluates MAE, RMSE, and R2 score.
Saves:
  - saved_models/plan_model.pkl
  - saved_models/plan_preprocessor.pkl
"""

import os
import pickle
import numpy as np
import pandas as pd
from sklearn.model_selection import train_test_split
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.preprocessing import LabelEncoder
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
DATASET_PATH = os.path.join(CURRENT_DIR, 'datasets', 'plan_recommendation_dataset.csv')
MODEL_DIR = os.path.join(CURRENT_DIR, 'saved_models')
PLAN_MODEL_PKL = os.path.join(MODEL_DIR, 'plan_model.pkl')
PLAN_PREPROCESSOR_PKL = os.path.join(MODEL_DIR, 'plan_preprocessor.pkl')

CATEGORICAL_COLS = [
    'categoryGroupA',
    'categoryGroupB',
    'planType',
    'scheduleType',
    'effortLevel',
    'costImpact',
    'resourceImpact',
]

NUMERIC_COLS = [
    'distanceMeters',
    'overlapDays',
    'categoryClashScore',
    'combinedEstimatedValue',
    'sameDepartment',
    'digsBoth',
    'blocksRoadBoth',
    'delayDays',
]

TARGET_COL = 'planEffectivenessScore'

def train_and_save():
    if not os.path.exists(DATASET_PATH):
        from generate_plan_dataset import generate_samples
        generate_samples()

    df = pd.read_csv(DATASET_PATH)
    print(f"[TrainPlanModel] Loaded dataset: {df.shape}")

    # Feature preprocessing
    encoders = {}
    encoded_cols = []

    for col in CATEGORICAL_COLS:
        le = LabelEncoder()
        df[col + '_enc'] = le.fit_transform(df[col].astype(str))
        encoders[col] = le
        encoded_cols.append(col + '_enc')

    # Interaction & engineered features
    df['dist_x_overlap'] = np.log1p(df['distanceMeters']) * np.log1p(df['overlapDays'])
    df['clash_impact_ratio'] = df['categoryClashScore'] / (1.0 + np.maximum(df['distanceMeters'], 1.0) / 1000.0)

    feature_cols = NUMERIC_COLS + encoded_cols + ['dist_x_overlap', 'clash_impact_ratio']

    X = df[feature_cols]
    y = df[TARGET_COL]

    X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.15, random_state=42)

    model = GradientBoostingRegressor(
        n_estimators=300,
        learning_rate=0.05,
        max_depth=5,
        subsample=0.85,
        random_state=42
    )

    model.fit(X_train, y_train)

    y_pred = model.predict(X_test)
    mae = mean_absolute_error(y_test, y_pred)
    rmse = np.sqrt(mean_squared_error(y_test, y_pred))
    r2 = r2_score(y_test, y_pred)

    print(f"\n--- MODEL 2 EVALUATION METRICS ---")
    print(f"  MAE  : {mae:.3f} points")
    print(f"  RMSE : {rmse:.3f} points")
    print(f"  R2   : {r2:.4f}")

    os.makedirs(MODEL_DIR, exist_ok=True)

    with open(PLAN_MODEL_PKL, 'wb') as f:
        pickle.dump({
            'model': model,
            'feature_cols': feature_cols,
            'metrics': {'mae': float(mae), 'rmse': float(rmse), 'r2': float(r2)},
        }, f, protocol=pickle.HIGHEST_PROTOCOL)

    with open(PLAN_PREPROCESSOR_PKL, 'wb') as f:
        pickle.dump({
            'encoders': encoders,
            'feature_cols': feature_cols,
            'categorical_cols': CATEGORICAL_COLS,
            'numeric_cols': NUMERIC_COLS,
        }, f, protocol=pickle.HIGHEST_PROTOCOL)

    print(f"\n[TrainPlanModel] Saved Model 2 to {PLAN_MODEL_PKL}")
    print(f"[TrainPlanModel] Saved Preprocessor to {PLAN_PREPROCESSOR_PKL}")

if __name__ == '__main__':
    train_and_save()
