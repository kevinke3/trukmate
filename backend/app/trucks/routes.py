"""Truck (fleet) endpoints. Managers manage the fleet; drivers may read it."""
from flask import Blueprint, request
from flask_login import current_user, login_required

from ..extensions import db
from ..models import Truck, User
from ..utils import ApiError, ok, require_fields

trucks_bp = Blueprint("trucks", __name__)


def _manager_only():
    if not current_user.is_manager:
        raise ApiError("Only the manager can manage the fleet.", 403)


@trucks_bp.get("")
@login_required
def list_trucks():
    trucks = Truck.query.order_by(Truck.reg_number.asc()).all()
    return ok([t.to_dict() for t in trucks])


@trucks_bp.post("")
@login_required
def create_truck():
    _manager_only()
    data = request.get_json(silent=True) or {}
    require_fields(data, ["reg_number"])

    reg = data["reg_number"].strip().upper()
    if Truck.query.filter_by(reg_number=reg).first():
        raise ApiError("A truck with that registration already exists.", 409)

    truck = Truck(
        reg_number=reg,
        name=(data.get("name") or "").strip() or None,
        make=(data.get("make") or "").strip() or None,
        status=(data.get("status") or "active").strip(),
    )
    _assign_driver(truck, data.get("driver_id"))
    db.session.add(truck)
    db.session.commit()
    return ok(truck.to_dict(), 201)


@trucks_bp.put("/<int:truck_id>")
@login_required
def update_truck(truck_id):
    _manager_only()
    truck = db.session.get(Truck, truck_id)
    if truck is None:
        raise ApiError("Truck not found.", 404)

    data = request.get_json(silent=True) or {}
    if data.get("reg_number"):
        reg = data["reg_number"].strip().upper()
        existing = Truck.query.filter_by(reg_number=reg).first()
        if existing and existing.id != truck.id:
            raise ApiError("A truck with that registration already exists.", 409)
        truck.reg_number = reg
    if "name" in data:
        truck.name = (data.get("name") or "").strip() or None
    if "make" in data:
        truck.make = (data.get("make") or "").strip() or None
    if data.get("status"):
        truck.status = data["status"].strip()
    if "driver_id" in data:
        _assign_driver(truck, data.get("driver_id"))

    db.session.commit()
    return ok(truck.to_dict())


@trucks_bp.delete("/<int:truck_id>")
@login_required
def delete_truck(truck_id):
    _manager_only()
    truck = db.session.get(Truck, truck_id)
    if truck is None:
        raise ApiError("Truck not found.", 404)
    if truck.trips.count() > 0:
        raise ApiError(
            "This truck has logged trips and cannot be deleted.", 409
        )
    db.session.delete(truck)
    db.session.commit()
    return ok({"message": "Truck deleted."})


def _assign_driver(truck, driver_id):
    """Attach ``driver_id`` to ``truck``, enforcing one-truck-per-driver."""
    if driver_id in (None, "", 0):
        truck.driver_id = None
        return
    driver = db.session.get(User, int(driver_id))
    if driver is None or not driver.is_driver:
        raise ApiError("A valid driver_id is required.", 400)
    # Free the driver's previous truck, if any, to keep the 1:1 mapping.
    if driver.truck and driver.truck.id != truck.id:
        driver.truck.driver_id = None
    truck.driver_id = driver.id
