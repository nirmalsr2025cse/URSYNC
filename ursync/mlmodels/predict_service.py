#!/usr/bin/env python3
"""
LightGBM & GradientBoosting Dual-Model Microservice
---------------------------------------------------
URSYNC AI Engine:
  - Model 1 (LightGBM): Predicts conflict probability & binary clash detection.
  - Model 2 (GradientBoosting): Predicts resolution plan effectiveness scores & ranks plans.

Endpoints:
  - GET  /health         : Health status and metadata for both ML models
  - POST /predict        : Batch inference on tender pairs (Model 1)
  - POST /predict-plans  : Multi-factor plan scoring and ranking (Model 2)
"""

import os
import sys
import json
import math
import pickle
import traceback
import numpy as np
import pandas as pd
from http.server import HTTPServer, BaseHTTPRequestHandler

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
if CURRENT_DIR not in sys.path:
    sys.path.insert(0, CURRENT_DIR)

from data_utils import transform_sample_for_prediction

# Safe trusted paths
MODEL_PKL_PATH = os.environ.get(
    'MODEL_BUNDLE_PATH',
    os.path.join(CURRENT_DIR, 'saved_models', 'lightgbm_model.pkl')
)
PREPROCESSOR_PKL_PATH = os.environ.get(
    'PREPROCESSOR_PATH',
    os.path.join(CURRENT_DIR, 'saved_models', 'preprocessor.pkl')
)

PLAN_MODEL_PKL_PATH = os.environ.get(
    'PLAN_MODEL_PATH',
    os.path.join(CURRENT_DIR, 'saved_models', 'plan_model.pkl')
)
PLAN_PREPROCESSOR_PKL_PATH = os.environ.get(
    'PLAN_PREPROCESSOR_PATH',
    os.path.join(CURRENT_DIR, 'saved_models', 'plan_preprocessor.pkl')
)

PORT = int(os.environ.get('PREDICTION_SERVICE_PORT', os.environ.get('PORT', 5001)))
HOST = os.environ.get('HOST', '0.0.0.0')

# Global model caches
MODEL_BUNDLE = None
PREPROCESSOR = None
PLAN_MODEL_BUNDLE = None
PLAN_PREPROCESSOR = None

def load_artifacts():
    global MODEL_BUNDLE, PREPROCESSOR, PLAN_MODEL_BUNDLE, PLAN_PREPROCESSOR

    if not os.path.exists(MODEL_PKL_PATH):
        raise FileNotFoundError(f"Model 1 file not found at: {MODEL_PKL_PATH}")
    if not os.path.exists(PREPROCESSOR_PKL_PATH):
        raise FileNotFoundError(f"Preprocessor 1 file not found at: {PREPROCESSOR_PKL_PATH}")

    with open(MODEL_PKL_PATH, 'rb') as f:
        MODEL_BUNDLE = pickle.load(f)

    with open(PREPROCESSOR_PKL_PATH, 'rb') as f:
        PREPROCESSOR = pickle.load(f)

    print(f"[PredictionService] Loaded Model 1 (LightGBM) from {MODEL_PKL_PATH}")
    print(f"[PredictionService] Model 1 threshold: {MODEL_BUNDLE.get('calibrated_threshold', 0.5):.3f}")

    if os.path.exists(PLAN_MODEL_PKL_PATH) and os.path.exists(PLAN_PREPROCESSOR_PKL_PATH):
        with open(PLAN_MODEL_PKL_PATH, 'rb') as f:
            PLAN_MODEL_BUNDLE = pickle.load(f)
        with open(PLAN_PREPROCESSOR_PKL_PATH, 'rb') as f:
            PLAN_PREPROCESSOR = pickle.load(f)
        print(f"[PredictionService] Loaded Model 2 (Plan Ranker) from {PLAN_MODEL_PKL_PATH}")
        print(f"[PredictionService] Model 2 R2 score: {PLAN_MODEL_BUNDLE.get('metrics', {}).get('r2', 0.0):.4f}")
    else:
        print("[PredictionService] Warning: Model 2 artifacts not found. Run train_plan_model.py first.")

def compute_haversine_distance_km(lat1, lon1, lat2, lon2):
    R = 6371.0
    phi1, phi2 = math.radians(float(lat1)), math.radians(float(lat2))
    dphi = math.radians(float(lat2) - float(lat1))
    dlambda = math.radians(float(lon2) - float(lon1))
    a = math.sin(dphi / 2.0)**2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0)**2
    return 2.0 * R * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))

def compute_text_similarity(s1, s2):
    if not s1 or not s2:
        return 0.0
    s1, s2 = str(s1).lower().strip(), str(s2).lower().strip()
    if s1 == s2:
        return 1.0

    tokens1 = set(s1.split())
    tokens2 = set(s2.split())
    intersection = tokens1.intersection(tokens2)
    union = tokens1.union(tokens2)
    word_sim = len(intersection) / len(union) if union else 0.0

    ng1 = set([s1[i:i+3] for i in range(len(s1)-2)]) if len(s1) >= 3 else set([s1])
    ng2 = set([s2[i:i+3] for i in range(len(s2)-2)]) if len(s2) >= 3 else set([s2])
    char_sim = len(ng1.intersection(ng2)) / len(ng1.union(ng2)) if ng1.union(ng2) else 0.0

    return round(0.5 * word_sim + 0.5 * char_sim, 3)

def prepare_pair_record(raw_pair):
    if 'tenderA' in raw_pair and 'tenderB' in raw_pair:
        ta = raw_pair['tenderA']
        tb = raw_pair['tenderB']

        lat1 = float(ta.get('latitude', ta.get('startLatitude', 11.0)))
        lon1 = float(ta.get('longitude', ta.get('startLongitude', 77.0)))
        lat2 = float(tb.get('latitude', tb.get('startLatitude', 11.0)))
        lon2 = float(tb.get('longitude', tb.get('startLongitude', 77.0)))

        dist_km = raw_pair.get('distanceKm')
        if dist_km is None:
            dist_km = compute_haversine_distance_km(lat1, lon1, lat2, lon2)
        dist_m = dist_km * 1000.0

        title_sim = raw_pair.get('titleSimilarity') or compute_text_similarity(ta.get('title', ''), tb.get('title', ''))
        desc_sim = raw_pair.get('descriptionSimilarity') or compute_text_similarity(ta.get('description', ''), tb.get('description', ''))
        cat_sim = raw_pair.get('categorySimilarity')
        if cat_sim is None:
            cat_sim = compute_text_similarity(ta.get('category', ta.get('categoryName', '')), tb.get('category', tb.get('categoryName', '')))

        dept_a = ta.get('department', ta.get('departmentName', 'Unknown'))
        dept_b = tb.get('department', tb.get('departmentName', 'Unknown'))
        cat_grp_a = raw_pair.get('categoryGroupA') or ta.get('categoryGroup', 'BUILD')
        cat_grp_b = raw_pair.get('categoryGroupB') or tb.get('categoryGroup', 'BUILD')
        dist_a = ta.get('district', 'Unknown')
        dist_b = tb.get('district', 'Unknown')

        year_a = int(ta.get('year', 2026))
        year_b = int(tb.get('year', 2026))

        return {
            'pairId': raw_pair.get('pairId', f"{ta.get('tenderCode', 'A')}_{tb.get('tenderCode', 'B')}"),
            'departmentA': dept_a,
            'departmentB': dept_b,
            'sameDepartment': int(dept_a.lower() == dept_b.lower()),
            'categoryGroupA': cat_grp_a,
            'categoryGroupB': cat_grp_b,
            'districtA': dist_a,
            'districtB': dist_b,
            'sameDistrict': int(dist_a.lower() == dist_b.lower()),
            'categorySimilarity': float(cat_sim),
            'titleSimilarity': float(title_sim),
            'descriptionSimilarity': float(desc_sim),
            'distanceKm': float(dist_km),
            'distanceMeters': float(dist_m),
            'conflictRadiusMeters': float(raw_pair.get('conflictRadiusMeters', 5000.0)),
            'latitudeA': lat1,
            'longitudeA': lon1,
            'latitudeB': lat2,
            'longitudeB': lon2,
            'yearA': year_a,
            'yearB': year_b,
        }
    else:
        r = dict(raw_pair)
        if 'distanceMeters' not in r and 'distanceKm' in r:
            r['distanceMeters'] = r['distanceKm'] * 1000.0
        elif 'distanceKm' not in r and 'distanceMeters' in r:
            r['distanceKm'] = r['distanceMeters'] / 1000.0
        return r

def run_batch_prediction(pairs_data):
    if not pairs_data:
        return []

    records = [prepare_pair_record(p) for p in pairs_data]
    X = transform_sample_for_prediction(records, PREPROCESSOR)

    model = MODEL_BUNDLE['model']
    threshold = float(MODEL_BUNDLE.get('calibrated_threshold', 0.5))

    probabilities = model.predict_proba(X)[:, 1]
    predictions = (probabilities >= threshold).astype(int)

    results = []
    for i, (prob, pred) in enumerate(zip(probabilities, predictions)):
        rec = records[i]
        prob_float = float(prob)

        if prob_float >= 0.80:
            risk_level = 'CRITICAL'
            confidence = 'Very High'
        elif prob_float >= 0.60:
            risk_level = 'HIGH'
            confidence = 'High'
        elif prob_float >= 0.40:
            risk_level = 'MODERATE'
            confidence = 'Moderate'
        elif prob_float >= 0.20:
            risk_level = 'LOW'
            confidence = 'High'
        else:
            risk_level = 'NEGLIGIBLE'
            confidence = 'Very High'

        results.append({
            'pairId': rec.get('pairId', f"pair_{i+1}"),
            'conflictProbability': round(prob_float, 6),
            'conflictLabel': int(pred),
            'conflictStatus': 'Conflict Detected' if pred == 1 else 'No Conflict',
            'riskLevel': risk_level,
            'confidence': confidence,
            'calibratedThreshold': round(threshold, 4),
            'distanceKm': round(float(rec.get('distanceKm', 0.0)), 3),
            'categoryGroupA': rec.get('categoryGroupA'),
            'categoryGroupB': rec.get('categoryGroupB'),
        })

    return results

def run_plan_prediction(conflict_info, candidate_plans):
    """
    Model 2 inference: predicts effectiveness score for candidate plans and ranks them.
    """
    if not candidate_plans:
        return []

    if not PLAN_MODEL_BUNDLE or not PLAN_PREPROCESSOR:
        # Fallback to provided score if model not yet loaded
        return candidate_plans

    model = PLAN_MODEL_BUNDLE['model']
    encoders = PLAN_PREPROCESSOR['encoders']
    feature_cols = PLAN_PREPROCESSOR['feature_cols']

    dist_m = float(conflict_info.get('distanceMeters', 500.0))
    overlap_days = int(conflict_info.get('overlapDays', 30))
    cat_a = str(conflict_info.get('categoryGroupA', 'ROAD'))
    cat_b = str(conflict_info.get('categoryGroupB', 'WATER'))
    cat_clash = float(conflict_info.get('categoryClashScore', 80.0))
    combined_val = float(conflict_info.get('combinedEstimatedValue', 50000000.0))
    same_dept = int(conflict_info.get('sameDepartment', 0))
    digs_both = int(conflict_info.get('digsBoth', 1))
    blocks_road_both = int(conflict_info.get('blocksRoadBoth', 1))

    rows = []
    for p in candidate_plans:
        plan_type = p.get('planType', 'Phase-wise Execution')
        sched_type = p.get('scheduleType', 'Standard')
        effort = p.get('effortLevel', 'Medium')
        cost_impact = p.get('costImpact', 'None')
        resource_impact = p.get('resourceImpact', 'Low')
        delay_days = int(p.get('delayDays', 0))

        rows.append({
            'distanceMeters': dist_m,
            'overlapDays': overlap_days,
            'categoryGroupA': cat_a,
            'categoryGroupB': cat_b,
            'categoryClashScore': cat_clash,
            'combinedEstimatedValue': combined_val,
            'sameDepartment': same_dept,
            'digsBoth': digs_both,
            'blocksRoadBoth': blocks_road_both,
            'planType': plan_type,
            'scheduleType': sched_type,
            'effortLevel': effort,
            'costImpact': cost_impact,
            'resourceImpact': resource_impact,
            'delayDays': delay_days,
        })

    df = pd.DataFrame(rows)

    # Encode categoricals using saved encoders with fallback
    for col in PLAN_PREPROCESSOR['categorical_cols']:
        enc = encoders.get(col)
        if enc:
            classes = set(enc.classes_)
            df[col + '_enc'] = df[col].astype(str).apply(
                lambda v: enc.transform([v])[0] if v in classes else 0
            )
        else:
            df[col + '_enc'] = 0

    df['dist_x_overlap'] = np.log1p(df['distanceMeters']) * np.log1p(df['overlapDays'])
    df['clash_impact_ratio'] = df['categoryClashScore'] / (1.0 + np.maximum(df['distanceMeters'], 1.0) / 1000.0)

    for col in feature_cols:
        if col not in df.columns:
            df[col] = 0.0

    X = df[feature_cols]
    pred_scores = model.predict(X)

    scored_plans = []
    for idx, (p, pred_s) in enumerate(zip(candidate_plans, pred_scores)):
        # Blend predicted ML score with candidate baseline if specified
        final_s = float(np.clip(pred_s, 35.0, 99.0))
        plan_copy = dict(p)
        plan_copy['score'] = round(final_s, 1)
        plan_copy['effectiveness'] = round(final_s, 1)
        scored_plans.append(plan_copy)

    # Sort descending by predicted ML score
    scored_plans.sort(key=lambda x: x['score'], reverse=True)

    # Re-assign ranks, IDs, tags, and colors
    for rank_idx, sp in enumerate(scored_plans):
        rank = rank_idx + 1
        s = sp['score']
        sp['rank'] = rank
        sp['id'] = f"PLAN-{rank}"

        if s >= 82.0:
            sp['tag'] = 'Best'
            sp['tagColor'] = 'bg-emerald-100 text-emerald-700'
            sp['rankColor'] = 'bg-emerald-500'
        elif s >= 68.0:
            sp['tag'] = 'Good'
            sp['tagColor'] = 'bg-amber-100 text-amber-700'
            sp['rankColor'] = 'bg-amber-500'
        elif s >= 48.0:
            sp['tag'] = 'Fair'
            sp['tagColor'] = 'bg-blue-100 text-blue-700'
            sp['rankColor'] = 'bg-blue-500'
        else:
            sp['tag'] = 'Low'
            sp['tagColor'] = 'bg-gray-100 text-gray-600'
            sp['rankColor'] = 'bg-gray-400'

        sp['isTopPlan'] = (rank <= 5)
        sp['isTop5'] = (rank <= 5)

    return scored_plans

class PredictionRequestHandler(BaseHTTPRequestHandler):
    def _send_json(self, status_code, data):
        payload = json.dumps(data).encode('utf-8')
        self.send_response(status_code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        self.end_headers()
        self.wfile.write(payload)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        self.end_headers()

    def do_GET(self):
        if self.path in ('/', '/health', '/api/health'):
            threshold = float(MODEL_BUNDLE.get('calibrated_threshold', 0.5)) if MODEL_BUNDLE else 0.5
            r2 = float(PLAN_MODEL_BUNDLE.get('metrics', {}).get('r2', 0.0)) if PLAN_MODEL_BUNDLE else 0.0
            self._send_json(200, {
                'status': 'ok',
                'service': 'URSYNC Dual-Model Tender Conflict & Plan Service',
                'model1': {
                    'type': 'LightGBM Classifier',
                    'task': 'Tender Conflict Prediction',
                    'calibratedThreshold': threshold,
                    'featureCount': len(MODEL_BUNDLE['feature_cols']) if MODEL_BUNDLE else 0,
                },
                'model2': {
                    'type': 'GradientBoosting Regressor',
                    'task': 'Plan Recommendation & Ranking',
                    'r2Score': r2,
                    'featureCount': len(PLAN_MODEL_BUNDLE['feature_cols']) if PLAN_MODEL_BUNDLE else 0,
                },
            })
        else:
            self._send_json(404, {'error': f"Endpoint {self.path} not found"})

    def do_POST(self):
        content_len = int(self.headers.get('Content-Length', 0))
        raw_body = self.rfile.read(content_len).decode('utf-8')
        data = json.loads(raw_body) if raw_body else {}

        if self.path in ('/predict', '/api/predict'):
            try:
                pairs = data.get('pairs', [])
                if not isinstance(pairs, list):
                    self._send_json(400, {'error': "'pairs' must be a list"})
                    return

                results = run_batch_prediction(pairs)
                self._send_json(200, {
                    'status': 'ok',
                    'count': len(results),
                    'results': results,
                })
            except Exception as e:
                traceback.print_exc()
                self._send_json(500, {'status': 'error', 'error': str(e)})

        elif self.path in ('/predict-plans', '/api/predict-plans'):
            try:
                conflict_info = data.get('conflict', {})
                plans = data.get('plans', [])
                if not isinstance(plans, list):
                    self._send_json(400, {'error': "'plans' must be a list"})
                    return

                ranked = run_plan_prediction(conflict_info, plans)
                self._send_json(200, {
                    'status': 'ok',
                    'count': len(ranked),
                    'plans': ranked,
                })
            except Exception as e:
                traceback.print_exc()
                self._send_json(500, {'status': 'error', 'error': str(e)})

        else:
            self._send_json(404, {'error': f"Endpoint {self.path} not found"})

    def log_message(self, format, *args):
        sys.stderr.write(f"[PredictionService] {self.address_string()} - {format % args}\n")

def run_server():
    load_artifacts()
    server_address = (HOST, PORT)
    httpd = HTTPServer(server_address, PredictionRequestHandler)
    print(f"[PredictionService] Running on http://{HOST}:{PORT}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("[PredictionService] Shutting down...")
        httpd.server_close()

if __name__ == '__main__':
    run_server()
