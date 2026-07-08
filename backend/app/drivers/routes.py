"""Driver management endpoints (manager only, plus a driver self summary)."""
from flask import Blueprint, request
from flask_login import current_user, login_required

from ..extensions import db
from ..models import ROLE_DRIVER, STATUS_APPROVED, Truck, User
from ..utils import ApiError, ok, require_fields

drivers_bp = Blueprint("drivers", __name__)


def _manager_only():
    if not current_user.is_manager:
        raise ApiError("Only the manager can manage drivers.", 403)


def _driver_summary(driver):
    """Augment a driver dict with fleet/earnings figures for the manager UI."""
    trips = driver.trips.all()
    approved = [t for t in trips if t.status == STATUS_APPROVED]
    data = driver.to_dict()
    data.update(
        {
            "total_trips": len(trips),
            "approved_trips": len(approved),
            "pending_trips": sum(1 for t in trips if t.status == "pending"),
            "total_earnings": round(sum(t.profit for t in approved), 2),
        }
    )
    return data


@drivers_bp.get("")
@login_required
def list_drivers():
    _manager_only()
    drivers = (
        User.query.filter_by(role=ROLE_DRIVER)
        .order_by(User.name.asc())
        .all()
    )
    return ok([_driver_summary(d) for d in drivers])


@drivers_bp.get("/<int:driver_id>")
@login_required
def get_driver(driver_id):
    if current_user.is_driver and current_user.id != driver_id:
        raise ApiError("You do not have permission to view this driver.", 403)
    driver = db.session.get(User, driver_id)
    if driver is None or not driver.is_driver:
        raise ApiError("Driver not found.", 404)
    return ok(_driver_summary(driver))


@drivers_bp.post("")
@login_required
def create_driver():
    _manager_only()
    data = request.get_json(silent=True) or {}
    require_fields(data, ["name", "email", "password"])

    email = data["email"].strip().lower()
    if User.query.filter_by(email=email).first():
        raise ApiError("An account with that email already exists.", 409)

    driver = User(
        name=data["name"].strip(),
        email=email,
        phone=(data.get("phone") or "").strip() or None,
        role=ROLE_DRIVER,
    )
    driver.set_password(data["password"])
    db.session.add(driver)
    db.session.flush()

    truck_id = data.get("truck_id")
    if truck_id:
        truck = db.session.get(Truck, int(truck_id))
        if truck is None:
            raise ApiError("Truck not found.", 404)
        if truck.driver_id and truck.driver_id != driver.id:
            raise ApiError("That truck is already assigned to another driver.", 409)
        truck.driver_id = driver.id

    db.session.commit()
    return ok(_driver_summary(driver), 201)


@drivers_bp.put("/<int:driver_id>")
@login_required
def update_driver(driver_id):
    _manager_only()
    driver = db.session.get(User, driver_id)
    if driver is None or not driver.is_driver:
        raise ApiError("Driver not found.", 404)

    data = request.get_json(silent=True) or {}
    if data.get("name"):
        driver.name = data["name"].strip()
    if "phone" in data:
        driver.phone = (data.get("phone") or "").strip() or None
    if "is_active" in data:
        driver.is_active = bool(data["is_active"])
    if data.get("password"):
        driver.set_password(data["password"])

    if "truck_id" in data:
        # Detach current truck first, then attach the requested one.
        if driver.truck:
            driver.truck.driver_id = None
        truck_id = data.get("truck_id")
        if truck_id:
            truck = db.session.get(Truck, int(truck_id))
            if truck is None:
                raise ApiError("Truck not found.", 404)
            truck.driver_id = driver.id

    db.session.commit()
    return ok(_driver_summary(driver))
