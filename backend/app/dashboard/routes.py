"""Dashboard statistics and analytical reports for managers and drivers."""
from collections import Counter, defaultdict
from datetime import date

from flask import Blueprint
from flask_login import current_user, login_required

from ..models import (
    STATUS_APPROVED,
    STATUS_DECLINED,
    STATUS_PENDING,
    Trip,
    User,
)
from ..utils import ok

dashboard_bp = Blueprint("dashboard", __name__)

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
          "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


@dashboard_bp.get("/stats")
@login_required
def stats():
    """Headline figures. Manager sees the whole fleet; a driver sees their own."""
    if current_user.is_manager:
        return ok(_manager_stats())
    return ok(_driver_stats(current_user))


def _manager_stats():
    trips = Trip.query.all()
    approved = [t for t in trips if t.status == STATUS_APPROVED]

    total_revenue = round(sum(t.amount_earned for t in approved), 2)
    total_expenses = round(sum(t.total_expenses for t in approved), 2)
    total_profit = round(sum(t.profit for t in approved), 2)

    active_drivers = (
        User.query.filter_by(role="driver", is_active=True).count()
    )

    return {
        "scope": "manager",
        "total_revenue": total_revenue,
        "total_expenses": total_expenses,
        "total_profit": total_profit,
        "total_trips": len(trips),
        "pending_trips": sum(1 for t in trips if t.status == STATUS_PENDING),
        "approved_trips": len(approved),
        "declined_trips": sum(1 for t in trips if t.status == STATUS_DECLINED),
        "active_drivers": active_drivers,
    }


def _driver_stats(driver):
    trips = driver.trips.all()
    approved = [t for t in trips if t.status == STATUS_APPROVED]
    today = date.today()
    todays_trips = sum(t.number_of_trips for t in trips if t.trip_date == today)

    return {
        "scope": "driver",
        "assigned_truck": driver.truck.to_dict(include_driver=False) if driver.truck else None,
        "today": today.isoformat(),
        "trips_today": todays_trips,
        "total_trips": len(trips),
        "pending_trips": sum(1 for t in trips if t.status == STATUS_PENDING),
        "approved_trips": len(approved),
        "declined_trips": sum(1 for t in trips if t.status == STATUS_DECLINED),
        "total_earnings": round(sum(t.profit for t in approved), 2),
    }


@dashboard_bp.get("/reports")
@login_required
def reports():
    """Data series for the charts: monthly profit and material breakdown."""
    if current_user.is_manager:
        trips = Trip.query.filter_by(status=STATUS_APPROVED).all()
    else:
        trips = [t for t in current_user.trips.all() if t.status == STATUS_APPROVED]

    # Profit per calendar month of the current year.
    this_year = date.today().year
    monthly = defaultdict(float)
    for t in trips:
        if t.trip_date and t.trip_date.year == this_year:
            monthly[t.trip_date.month] += t.profit
    profit_overview = [
        {"month": MONTHS[m - 1], "profit": round(monthly.get(m, 0.0), 2)}
        for m in range(1, 13)
    ]

    # Trips grouped by material (weighted by number_of_trips).
    material_counter = Counter()
    for t in trips:
        material_counter[t.material or "Other"] += t.number_of_trips
    total = sum(material_counter.values()) or 1
    trips_by_material = [
        {
            "material": material,
            "trips": count,
            "percent": round(count * 100 / total, 1),
        }
        for material, count in material_counter.most_common()
    ]

    return ok(
        {
            "profit_overview": profit_overview,
            "trips_by_material": trips_by_material,
        }
    )
