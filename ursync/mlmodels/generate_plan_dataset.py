# mlmodels/generate_plan_dataset.py
"""
Synthetic Plan Recommendation Dataset Generator
-----------------------------------------------
Generates a realistic, domain-grounded dataset for training Model 2:
The Plan Recommendation and Scoring Engine.

Each sample represents a candidate resolution plan evaluated in the context
of an active tender conflict (proximity, overlap days, category clash, budget).
Target: planEffectivenessScore (continuous 0 to 100).
"""

import os
import random
import numpy as np
import pandas as pd

random.seed(42)
np.random.seed(42)

DATASET_DIR = os.path.join(os.path.dirname(__file__), 'datasets')
os.makedirs(DATASET_DIR, exist_ok=True)
OUTPUT_CSV = os.path.join(DATASET_DIR, 'plan_recommendation_dataset.csv')

PLAN_TYPES = [
    'Dynamic Zone-Swapping & Multi-Phase Allocation',
    'Sequential Handover & Milestone Execution',
    'Day-Wise Alternating & Combined Schedule',
    'Time-Slot Daily Shift Splitting',
    'Split Work Zones',
    'Phase-wise Execution',
    'Reschedule Later Project',
    'Reschedule Earlier Project',
    'Temporary Traffic Diversion',
    'Coordinated Trenching & Duct Sharing',
    'Night-Shift Execution',
    'Resource Reallocation',
    'Merge Duplicate Tenders',
]

SCHEDULE_TYPES = {
    'Dynamic Zone-Swapping & Multi-Phase Allocation': 'DynamicPhased',
    'Sequential Handover & Milestone Execution': 'Sequential',
    'Day-Wise Alternating & Combined Schedule': 'DaySplitting',
    'Time-Slot Daily Shift Splitting': 'TimeSplitting',
    'Split Work Zones': 'Standard',
    'Phase-wise Execution': 'Standard',
    'Reschedule Later Project': 'Standard',
    'Reschedule Earlier Project': 'Standard',
    'Temporary Traffic Diversion': 'Standard',
    'Coordinated Trenching & Duct Sharing': 'Standard',
    'Night-Shift Execution': 'TimeSplitting',
    'Resource Reallocation': 'Standard',
    'Merge Duplicate Tenders': 'Standard',
}

CATEGORY_GROUPS = ['ROAD', 'WATER', 'POWER', 'BUILD', 'IT', 'SERVICES', 'AGRI']
EFFORT_LEVELS = ['Low', 'Medium', 'High']
IMPACT_LEVELS = ['None', 'Low', 'Medium', 'High']

def generate_samples(n_samples=6000):
    rows = []

    for _ in range(n_samples):
        distance_meters = round(float(np.random.exponential(scale=1200.0)), 1)
        if distance_meters > 5000.0:
            distance_meters = round(random.uniform(50.0, 4800.0), 1)

        overlap_days = int(np.random.geometric(p=0.015))
        overlap_days = max(1, min(overlap_days, 365))

        cat_a = random.choice(CATEGORY_GROUPS)
        cat_b = random.choice(CATEGORY_GROUPS)

        # Category clash logic
        is_linear_a = cat_a in ['ROAD', 'WATER', 'POWER']
        is_linear_b = cat_b in ['ROAD', 'WATER', 'POWER']
        digs_a = cat_a in ['ROAD', 'WATER', 'POWER', 'BUILD', 'AGRI']
        digs_b = cat_b in ['ROAD', 'WATER', 'POWER', 'BUILD', 'AGRI']
        blocks_road_a = cat_a in ['ROAD', 'WATER']
        blocks_road_b = cat_b in ['ROAD', 'WATER']

        cat_clash_score = 0
        if digs_a and digs_b:
            cat_clash_score += 40
        if blocks_road_a or blocks_road_b:
            cat_clash_score += 25
        if is_linear_a and is_linear_b:
            cat_clash_score += 25
        if cat_a == cat_b:
            cat_clash_score += 10
        cat_clash_score = min(100, cat_clash_score)

        combined_value = float(np.random.lognormal(mean=16.0, sigma=1.5))
        same_dept = int(random.random() < 0.35)

        plan_type = random.choice(PLAN_TYPES)
        sched_type = SCHEDULE_TYPES[plan_type]

        effort = random.choice(EFFORT_LEVELS)
        cost_impact = random.choice(IMPACT_LEVELS)
        resource_impact = random.choice(IMPACT_LEVELS)

        # Delay days calculation
        if 'Sequential' in plan_type:
            delay_days = random.randint(15, 60)
        elif 'Reschedule' in plan_type:
            delay_days = random.randint(10, 45)
        else:
            delay_days = random.randint(0, 10)

        # Ground truth effectiveness scoring logic based on civil engineering dynamics
        base_score = 75.0

        if plan_type == 'Dynamic Zone-Swapping & Multi-Phase Allocation':
            base_score = 92.0
            if overlap_days >= 15:
                base_score += 5.0
            if is_linear_a or is_linear_b:
                base_score += 4.0
            if digs_a and digs_b:
                base_score += 3.0

        elif plan_type == 'Sequential Handover & Milestone Execution':
            base_score = 88.0
            if distance_meters < 100.0:
                base_score += 6.0  # Ultra-close proximity benefits massively from sequential handover
            if overlap_days > 60:
                base_score += 4.0
            if effort == 'Low':
                base_score += 3.0

        elif plan_type == 'Day-Wise Alternating & Combined Schedule':
            base_score = 84.0
            if distance_meters < 500.0 and overlap_days > 30:
                base_score += 8.0  # High synergy for shared corridor rotation
            if digs_a and digs_b:
                base_score += 4.0

        elif plan_type == 'Time-Slot Daily Shift Splitting':
            base_score = 82.0
            if blocks_road_a or blocks_road_b:
                base_score += 9.0  # Shift splitting is exceptionally effective when roads are blocked
            if distance_meters < 300.0:
                base_score += 5.0

        elif plan_type == 'Split Work Zones':
            base_score = 76.0
            if is_linear_a or is_linear_b:
                base_score += 10.0
            if distance_meters > 500.0:
                base_score += 6.0

        elif plan_type == 'Phase-wise Execution':
            base_score = 74.0
            if overlap_days >= 60:
                base_score += 8.0

        elif plan_type == 'Coordinated Trenching & Duct Sharing':
            base_score = 65.0
            if (cat_a == 'WATER' and cat_b == 'POWER') or (cat_a == 'ROAD' and cat_b in ['WATER', 'POWER']):
                base_score += 26.0  # Common duct sharing is a 90+ score for utility trench clashes!

        elif plan_type == 'Temporary Traffic Diversion':
            base_score = 60.0
            if blocks_road_a and blocks_road_b:
                base_score += 25.0

        elif plan_type == 'Night-Shift Execution':
            base_score = 62.0
            if blocks_road_a or blocks_road_b:
                base_score += 18.0

        elif plan_type == 'Resource Reallocation':
            base_score = 66.0
            if combined_value > 50000000.0:
                base_score += 12.0

        elif 'Reschedule' in plan_type:
            base_score = 70.0
            if delay_days < 20:
                base_score += 15.0
            else:
                base_score -= 8.0

        # Adjust for effort and cost impact
        if effort == 'High':
            base_score -= 6.0
        elif effort == 'Low':
            base_score += 4.0

        if cost_impact == 'High':
            base_score -= 7.0
        elif cost_impact == 'None':
            base_score += 5.0

        # Add slight realistic Gaussian noise
        noise = float(np.random.normal(loc=0.0, scale=2.5))
        final_score = round(max(35.0, min(99.0, base_score + noise)), 1)

        rows.append({
            'distanceMeters': distance_meters,
            'overlapDays': overlap_days,
            'categoryGroupA': cat_a,
            'categoryGroupB': cat_b,
            'categoryClashScore': cat_clash_score,
            'combinedEstimatedValue': round(combined_value, 2),
            'sameDepartment': same_dept,
            'digsBoth': int(digs_a and digs_b),
            'blocksRoadBoth': int(blocks_road_a and blocks_road_b),
            'planType': plan_type,
            'scheduleType': sched_type,
            'effortLevel': effort,
            'costImpact': cost_impact,
            'resourceImpact': resource_impact,
            'delayDays': delay_days,
            'planEffectivenessScore': final_score,
        })

    df = pd.DataFrame(rows)
    df.to_csv(OUTPUT_CSV, index=False)
    print(f"Generated {len(df)} plan training samples saved to {OUTPUT_CSV}")
    return df

if __name__ == '__main__':
    generate_samples()
