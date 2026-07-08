# TrukMate

TrukMate is a fleet **trip & earnings tracker** for trucking operations. Drivers
log the trips they run — the load carried, money earned and every expense — and
a manager reviews each trip (approve / decline) while watching fleet-wide
revenue, expenses and profit through a dashboard with charts.

It ships as a **Flask + SQLite** JSON API with a bundled **vanilla-JS single
page app** that renders two experiences from one codebase:

- **Driver** — a mobile-style app: dashboard (assigned truck, today's trips,
  earnings), log a new trip, trip summary with automatic profit calculation,
  "My Trips" filtered by status, chat with the manager, and a profile page.
- **Manager** — a sidebar dashboard: headline KPIs, a profit-overview line
  chart and trips-by-material donut, recent trips, trip review, driver and
  truck management, reports, and per-driver messaging.

## Tech stack

- Python 3, Flask, Flask-SQLAlchemy, Flask-Login, Flask-Cors
- SQLite (file-based, zero config)
- Vanilla HTML/CSS/JavaScript (no build step), served by Flask

## Project structure

```
backend/
  app/
    __init__.py         # application factory
    extensions.py       # db, login_manager, cors
    models.py           # User, Truck, Trip, Message, Notification
    utils.py            # JSON helpers, validation, decorators
    auth/               # login / logout / me
    trips/              # log, list/filter, edit, review (approve/decline)
    trucks/             # fleet CRUD
    drivers/            # driver management + summaries
    messages/           # one chat thread per driver
    notifications/      # in-app alerts (+ service helper)
    dashboard/          # stats + report series for charts
  config.py             # environment-driven config
  run.py                # dev entry point (creates tables, serves app)
  seed.py               # demo data (resets the database)
  requirements.txt
frontend/
  index.html            # SPA shell + SVG icon sprite
  style.css             # navy/white theme, mobile + desktop layouts
  script.js             # API client, router, all views & charts
```

## Getting started

```bash
cd backend
python3 -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt

python seed.py                    # create tables + load demo data (resets DB)
python run.py                     # serves API + frontend at http://localhost:5000
```

Open http://localhost:5000 and sign in with a demo account.

### Demo accounts

| Role    | Email                   | Password    |
| ------- | ----------------------- | ----------- |
| Manager | `manager@trukmate.test` | `manager123` |
| Driver  | `john@trukmate.test`    | `driver123`  |
| Driver  | `peter@trukmate.test`   | `driver123`  |
| Driver  | `mary@trukmate.test`    | `driver123`  |

## How profit is calculated

Every trip stores the amount earned from the load plus optional expenses (fuel,
cess fee, loader charges, mileage fee, other). The trip's profit is:

```
profit = amount_earned - (fuel_cost + cess_fee + loader_charges + mileage_fee + other_expenses)
```

Fleet KPIs (revenue / expenses / profit) sum the corresponding values across
**approved** trips only.

## API overview

All endpoints are prefixed with `/api` and use session-cookie auth
(Flask-Login). Responses are `{"data": ...}` on success and
`{"error": ..., "details": ...}` on failure.

| Area          | Endpoints |
| ------------- | --------- |
| Auth          | `POST /auth/login`, `POST /auth/logout`, `GET/PUT /auth/me`, `POST /auth/register` |
| Trips         | `GET/POST /trips`, `GET/PUT/DELETE /trips/<id>`, `POST /trips/<id>/approve`, `POST /trips/<id>/decline` |
| Trucks        | `GET/POST /trucks`, `PUT/DELETE /trucks/<id>` |
| Drivers       | `GET/POST /drivers`, `GET/PUT /drivers/<id>` |
| Messages      | `GET/POST /messages`, `GET /messages/threads`, `GET /messages/unread-count` |
| Notifications | `GET /notifications`, `POST /notifications/<id>/read`, `POST /notifications/read-all` |
| Dashboard     | `GET /dashboard/stats`, `GET /dashboard/reports` |

The first account ever created becomes the manager; after that only the manager
can create additional accounts (drivers are added from the Drivers page).
