"""Trip endpoints: logging trips, listing/filtering and manager review."""
from datetime import datetime

from flask import Blueprint, request
from flask_login import current_user, login_required

from ..extensions import db
from ..models import (
    STATUS_APPROVED,
    STATUS_DECLINED,
    STATUS_PENDING,
    VALID_STATUSES,
    Trip,
    Truck,
    User,
    parse_date,
    parse_time,
)
from ..notifications.service import notify
from ..utils import ApiError, ok, parse_float, parse_int, require_fields

trips_bp = Blueprint("trips", __name__)


def _get_trip_or_404(trip_id):
    trip = db.session.get(Trip, trip_id)
    if trip is None:
        raise ApiError("Trip not found.", 404)
    return trip


def _assert_can_view(trip):
    if current_user.is_manager or trip.driver_id == current_user.id:
        return
    raise ApiError("You do not have permission to view this trip.", 403)


def _apply_payload(trip, data):
    """Copy editable fields from ``data`` onto ``trip``."""
    require_fields(data, ["delivery_location", "amount_earned"])

    try:
        if data.get("date") is not None:
            trip.trip_date = parse_date(data.get("date"))
        if "time" in data:
            trip.trip_time = parse_time(data.get("time"))
    except ValueError as exc:
        raise ApiError(str(exc), 400)

    trip.delivery_location = data["delivery_location"].strip()
    trip.material = (data.get("material") or "Sand").strip() or "Sand"
    trip.number_of_trips = max(parse_int(data.get("number_of_trips"), 1), 1)
    trip.amount_earned = parse_float(data.get("amount_earned"))
    trip.fuel_cost = parse_float(data.get("fuel_cost"))
    trip.cess_fee = parse_float(data.get("cess_fee"))
    trip.loader_charges = parse_float(data.get("loader_charges"))
    trip.mileage_fee = parse_float(data.get("mileage_fee"))
    trip.other_expenses = parse_float(data.get("other_expenses"))
    trip.remarks = (data.get("remarks") or "").strip() or None


@trips_bp.get("")
@login_required
def list_trips():
    """List trips.

    Managers see every trip; drivers only see their own. Supports filtering by
    ``status``, ``driver_id`` (manager only) and ``material``.
    """
    query = Trip.query
    if current_user.is_driver:
        query = query.filter_by(driver_id=current_user.id)
    else:
        driver_id = request.args.get("driver_id", type=int)
        if driver_id:
            query = query.filter_by(driver_id=driver_id)

    status = request.args.get("status")
    if status and status != "all":
        if status not in VALID_STATUSES:
            raise ApiError("Invalid status filter.", 400)
        query = query.filter_by(status=status)

    material = request.args.get("material")
    if material and material != "all":
        query = query.filter_by(material=material)

    trips = query.order_by(Trip.trip_date.desc(), Trip.created_at.desc()).all()
    return ok([t.to_dict() for t in trips])


@trips_bp.get("/<int:trip_id>")
@login_required
def get_trip(trip_id):
    trip = _get_trip_or_404(trip_id)
    _assert_can_view(trip)
    return ok(trip.to_dict())


@trips_bp.post("")
@login_required
def create_trip():
    """Log a new trip. Drivers log their own; a manager may specify a driver."""
    data = request.get_json(silent=True) or {}

    if current_user.is_driver:
        driver = current_user
    else:
        driver_id = data.get("driver_id")
        driver = db.session.get(User, int(driver_id)) if driver_id else None
        if driver is None or not driver.is_driver:
            raise ApiError("A valid driver_id is required.", 400)

    trip = Trip(driver_id=driver.id, status=STATUS_PENDING)

    # Truck: explicit truck_id wins, else the driver's assigned truck.
    truck_id = data.get("truck_id")
    if truck_id:
        truck = db.session.get(Truck, int(truck_id))
        if truck is None:
            raise ApiError("Truck not found.", 404)
        trip.truck_id = truck.id
    elif driver.truck:
        trip.truck_id = driver.truck.id

    _apply_payload(trip, data)
    db.session.add(trip)
    db.session.flush()

    # Notify the manager(s) that a trip is awaiting review.
    for manager in User.query.filter_by(role="manager", is_active=True).all():
        notify(
            manager.id,
            "New trip submitted",
            f"{driver.name} logged a {trip.material} trip to {trip.delivery_location}.",
            category="trip",
            commit=False,
        )
    db.session.commit()
    return ok(trip.to_dict(), 201)


@trips_bp.put("/<int:trip_id>")
@login_required
def update_trip(trip_id):
    """Edit a trip. Drivers may only edit their own trips while pending."""
    trip = _get_trip_or_404(trip_id)
    if current_user.is_driver:
        if trip.driver_id != current_user.id:
            raise ApiError("You can only edit your own trips.", 403)
        if trip.status != STATUS_PENDING:
            raise ApiError("Only pending trips can be edited.", 409)

    data = request.get_json(silent=True) or {}
    _apply_payload(trip, data)
    db.session.commit()
    return ok(trip.to_dict())


@trips_bp.delete("/<int:trip_id>")
@login_required
def delete_trip(trip_id):
    trip = _get_trip_or_404(trip_id)
    if current_user.is_driver:
        if trip.driver_id != current_user.id:
            raise ApiError("You can only delete your own trips.", 403)
        if trip.status != STATUS_PENDING:
            raise ApiError("Only pending trips can be deleted.", 409)
    db.session.delete(trip)
    db.session.commit()
    return ok({"message": "Trip deleted."})


def _review(trip_id, new_status):
    trip = _get_trip_or_404(trip_id)
    data = request.get_json(silent=True) or {}
    trip.status = new_status
    trip.review_note = (data.get("note") or "").strip() or None
    trip.reviewed_at = datetime.utcnow()
    db.session.flush()

    verb = "approved" if new_status == STATUS_APPROVED else "declined"
    notify(
        trip.driver_id,
        f"Trip {verb}",
        f"Your {trip.material} trip to {trip.delivery_location} was {verb}.",
        category="trip",
        commit=False,
    )
    db.session.commit()
    return ok(trip.to_dict())


@trips_bp.post("/<int:trip_id>/approve")
@login_required
def approve_trip(trip_id):
    if not current_user.is_manager:
        raise ApiError("Only the manager can review trips.", 403)
    return _review(trip_id, STATUS_APPROVED)


@trips_bp.post("/<int:trip_id>/decline")
@login_required
def decline_trip(trip_id):
    if not current_user.is_manager:
        raise ApiError("Only the manager can review trips.", 403)
    return _review(trip_id, STATUS_DECLINED)
