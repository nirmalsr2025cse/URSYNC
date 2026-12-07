# 🚀 URSYNC — Complete Project Setup & Execution Guide

This document provides step-by-step instructions to set up, configure, and run all three core components of the **URSYNC (Tamil Nadu Tender Coordination & Conflict Resolution)** platform:
1. **MLModels Microservice** (Python Dual-Model AI Engine — Port `5001`)
2. **Backend Server** (Node.js / Express / MongoDB — Port `5000`)
3. **Frontend Application** (React / Vite / Tailwind CSS — Port `5173`)

---

## 📌 System Architecture & Port Mapping

```
+--------------------------------------------------------------------------+
|                        URSYNC Platform Architecture                      |
+--------------------------------------------------------------------------+
|                                                                          |
|   Frontend Client (React + Vite)  ----->   http://localhost:5173         |
|         │                                                                |
|         ▼ (REST API calls)                                               |
|   Backend API (Node.js + Express) ----->   http://localhost:5000/api     |
|         │                  │                                             |
|         ▼ (Mongoose)       ▼ (HTTP /predict & /predict-plans)            |
|   MongoDB Database   ML Models Microservice -----> http://127.0.0.1:5001 |
|                                                                          |
+--------------------------------------------------------------------------+
```

| Service | Technology | Port / URL | Description |
| :--- | :--- | :--- | :--- |
| **Frontend** | React 18, Vite, Tailwind CSS | `http://localhost:5173` | Interactive Government Portal & Conflict Dashboard |
| **Backend** | Node.js (v18+), Express, Mongoose | `http://localhost:5000` | Core API, Auth, Cron jobs, Tender DB |
| **MLModels** | Python 3.9–3.12, LightGBM, Scikit-learn | `http://127.0.0.1:5001` | Conflict Prediction & Plan Optimization Microservice |
| **Database** | MongoDB | `mongodb://localhost:27017/ursync` | Local MongoDB or Atlas connection |

---

## 📋 Prerequisites

Ensure the following tools are installed on your system before proceeding:

- **Node.js**: `v18.0.0` or higher (`node -v`)
- **npm**: `v9.0.0` or higher (`npm -v`)
- **Python**: `3.9` to `3.12` (`python --version` or `python3 --version`)
- **MongoDB**: Local Community Server running on port `27017`, or a cloud MongoDB Atlas connection URI
- **Git** (optional, for version control)

---

## ⚡ Quick-Start (3-Terminal Cheat Sheet)

If you already have your environment setup and dependencies installed:

### Terminal 1: ML Microservice
```powershell
cd ursync/mlmodels
.\venv\Scripts\activate          # (Windows) or source venv/bin/activate (macOS/Linux)
python predict_service.py
```

### Terminal 2: Backend API
```powershell
cd ursync/backend
npm run dev
```

### Terminal 3: Frontend Client
```powershell
cd ursync/frontend
npm run dev
```

Open your browser and navigate to: **`http://localhost:5173`**

---

## 🛠️ Detailed Step-by-Step Installation & Run Guide

---

### Step 1: Run the MLModels Microservice (Port 5001)

The machine learning engine hosts two models:
- **Model 1 (LightGBM)**: Predicts spatial-temporal clash probability between tender pairs (`POST /predict`).
- **Model 2 (Plan Scoring & Ranking Engine)**: Multi-factor optimization for sequential, day-splitting, and zone-swapping resolution plans (`POST /predict-plans`).

#### 1. Navigate to the ML folder:
```bash
cd ursync/mlmodels
```

#### 2. Create and activate a Python virtual environment:

**On Windows (PowerShell / Command Prompt):**
```powershell
python -m venv venv
.\venv\Scripts\activate
```

**On macOS / Linux:**
```bash
python3 -m venv venv
source venv/bin/activate
```

#### 3. Install required Python packages:
```bash
pip install -r requirements.txt
```

*(Optional verification: packages installed include `numpy`, `pandas`, `scikit-learn`, `lightgbm`, `xgboost`, and `joblib`)*

#### 4. Start the ML Microservice:
```bash
python predict_service.py
```

You should see output similar to:
```text
[ML Service] LightGBM Model loaded successfully from saved_models/lightgbm_model.pkl
[ML Service] Plan Model loaded successfully from saved_models/plan_model.pkl
[ML Service] HTTP Prediction server listening on http://127.0.0.1:5001
```

#### 5. Verify Health Status:
Open another terminal or browser tab:
```bash
curl http://127.0.0.1:5001/health
```
Expected response: `{"status": "ok", "models": {"conflict_detection": true, "plan_scoring": true}}`

> **Note**: If you ever want to re-train the models from scratch:
> - `python train_model.py` (Trains base conflict models)
> - `python generate_plan_dataset.py` (Generates synthetic plan datasets)
> - `python train_plan_model.py` (Trains the multi-factor resolution plan model)

---

### Step 2: Run the Backend API Service (Port 5000)

The backend handles database persistence, user roles (Admin, Contractor, Department Employee), real-time notifications, cron conflict scanners, and resolution workflows.

#### 1. Navigate to the backend directory:
```bash
cd ursync/backend
```

#### 2. Configure Environment Variables (`.env`):
Ensure a `.env` file exists in `ursync/backend/`. A typical configuration:

```env
PORT=5000
MONGODB_URI=mongodb://localhost:27017/ursync
CLIENT_ORIGIN=http://localhost:5173
JWT_SECRET=ursync_jwt_super_secret_key_2026
JWT_EXPIRES_IN=7d
PREDICTION_SERVICE_URL=http://127.0.0.1:5001
CONFLICT_RADIUS_METERS=5000
RAZORPAY_MOCK_MODE=true
```

*(If using MongoDB Atlas, replace `MONGODB_URI` with your connection string: `mongodb+srv://<user>:<password>@cluster.mongodb.net/ursync`)*

#### 3. Install Node.js dependencies:
```bash
npm install
```

#### 4. (Optional but Recommended) Seed Conflict Combinations:
To populate realistic test tenders, ongoing project clashes, and corridor chains:
```bash
node src/scripts/seedAllConflictCombinations.js
```

#### 5. Start the backend development server:
```bash
npm run dev
```

Output:
```text
[Server] Connected to MongoDB at mongodb://localhost:27017/ursync
[Server] Express running on port 5000 in development mode
[Cron] Conflict detection scheduled job initialized
```

---

### Step 3: Run the Frontend Application (Port 5173)

The user-facing portal built with React, Vite, Tailwind CSS, and Chart.js.

#### 1. Navigate to the frontend directory:
```bash
cd ursync/frontend
```

#### 2. Configure Frontend Environment Variables (`.env`):
Ensure a `.env` file exists in `ursync/frontend/`:

```env
VITE_API_BASE_URL=http://localhost:5000/api
VITE_GOOGLE_MAPS_JS_KEY=YOUR_OPTIONAL_GOOGLE_MAPS_API_KEY
```

#### 3. Install frontend dependencies:
```bash
npm install
```

#### 4. Start the Vite development server:
```bash
npm run dev
```

Output:
```text
  VITE v8.0.16  ready in 450 ms

  ➜  Local:   http://localhost:5173/
  ➜  Network: use --host to expose
  ➜  press h + enter to show help
```

#### 5. Open in Browser:
Open **[http://localhost:5173](http://localhost:5173)** in Google Chrome, Microsoft Edge, or Mozilla Firefox.

---

## 👥 Default Roles & Authentication

The application supports multiple government roles switchable directly from the UI header or via authentication:
- **Admin**: Full authority to review conflicts, edit dates, and approve / apply AI or manual plans.
- **Department Head / Officer (PWD, TWAD, TNEB, HWD, etc.)**: Can review corridor conflicts involving their department and accept/reject reschedule proposals.
- **Contractor**: Field view of assigned projects, site windows, and shift cordon safety protocols.

---

## 🔍 Troubleshooting & FAQs

### 1. `EADDRINUSE: port 5000 already in use`
A previously terminated Node process may still be holding port 5000.
- **Windows**:
  ```powershell
  Get-Process -Id (Get-NetTCPConnection -LocalPort 5000).OwningProcess | Stop-Process -Force
  ```
- **macOS / Linux**:
  ```bash
  kill -9 $(lsof -ti:5000)
  ```

### 2. ML Service Connection Failed (`ECONNREFUSED 127.0.0.1:5001`)
- Verify that `predict_service.py` is actively running in Terminal 1.
- Test it with `curl http://127.0.0.1:5001/health`.
- If the ML service is stopped, the backend automatically falls back to rule-based conflict and plan scoring without crashing.

### 3. MongoDB Connection Timeout
- Ensure the MongoDB service is started:
  - **Windows**: Run `net start MongoDB` or verify the service in `services.msc`.
  - **macOS / Linux**: `sudo systemctl start mongod` or `brew services start mongodb-community`.

### 4. Frontend Production Build
To test or verify the production bundle:
```bash
cd ursync/frontend
npm run build
npm run preview
```

---

## 📁 Repository Directory Structure

```text
d:/URSYNC/URSYNC/ursync/
├── backend/
│   ├── src/
│   │   ├── config/              # Conflict category clash weights & bounds
│   │   ├── controllers/         # Conflict, Tender, Notification controllers
│   │   ├── jobs/                # Nightly node-cron conflict detection
│   │   ├── models/              # Mongoose schemas (Tender, Conflict, User)
│   │   ├── routes/              # Express API endpoints (/api/conflicts, etc.)
│   │   ├── scripts/             # Database seeders (seedAllConflictCombinations.js)
│   │   ├── services/            # Conflict detection, Plan generation, Notifications
│   │   └── server.js            # Express app entrypoint
│   ├── .env                     # Backend environment variables
│   └── package.json
│
├── frontend/
│   ├── src/
│   │   ├── api/                 # Axios API client wrapper
│   │   ├── components/          # Navigation, RoleContext, Modals, Badges
│   │   ├── pages/               # ConflictDetails.jsx, Conflicts.jsx, TenderView.jsx
│   │   └── main.jsx             # React DOM root
│   ├── .env                     # Frontend environment variables
│   ├── package.json
│   └── vite.config.js
│
└── mlmodels/
    ├── datasets/                # Generated synthetic tender datasets
    ├── saved_models/            # Trained LightGBM & GradientBoosting .pkl artifacts
    ├── predict_service.py       # Dual-model HTTP server (Port 5001)
    ├── train_model.py           # ML Model training script
    ├── train_plan_model.py      # Plan ranking model training script
    ├── requirements.txt         # Python dependencies
    └── venv/                    # Python virtual environment
```

---

🎉 **You are all set! With all three services running, you can fully explore tender conflict detection, spatial mapping, automated zone-swapping, and AI plan application in URSYNC.**
