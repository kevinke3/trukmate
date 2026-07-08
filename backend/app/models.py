"""SQLAlchemy models for TrukMate.

TrukMate is a trucking trip tracker. Drivers log the trips they run (loads
carried, money earned and the expenses incurred) and a manager reviews those
trips — approving or declining each one — while watching fleet-wide revenue,
expenses and profit.

Core entities:
    * :class:`User`   — an account that signs in (a ``manager`` or a ``driver``).
    * :class:`Truck`  — a vehicle in the fleet, optionally assigned to a driver.
    * :class:`Trip`   — a logged trip with its earnings/expenses and status.
    * :class:`Message`— a chat message between a driver and the manager.
    * :class:`Notification` — an in-app alert for a user.
"""
from datetime import date, datetime

from flask_login import UserMixin
from werkzeug.security import check_password_hash, generate_password_hash

from .extensions import db

# Roles recognised by the access control layer.
ROLE_MANAGER = "manager"
ROLE_DRIVER = "driver"
VALID_ROLES = (ROLE_MANAGER, ROLE_DRIVER)

# Trip lifecycle states.
STATUS_PENDING = "pending"
STATUS_APPROVED = "approved"
STATUS_DECLINED = "declined"
VALID_STATUSES = (STATUS_PENDING, STATUS_APPROVED, STATUS_DECLINED)

# Materials a truck typically hauls (free text is also accepted).
MATERIALS = ("Sand", "Ballast", "Hardcore", "Other")


class User(UserMixin, db.Model):
    """An authenticated account: either the fleet ``manager`` or a ``driver``."""

    __tablename__ = "users"

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(120), nullable=False)
    email = db.Column(db.String(120), unique=True, nullable=False, index=True)
    phone = db.Column(db.String(30), nullable=True)
    password_hash = db.Column(db.String(255), nullable=False)
    role = db.Column(db.String(20), nullable=False, default=ROLE_DRIVER)
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    avatar_url = db.Column(db.String(255), nullable=True)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    # A driver may be assigned one truck (managers have none).
    truck = db.relationship(
        "Truck", back_populates="driver", uselist=False,
        foreign_keys="Truck.driver_id",
    )
    trips = db.relationship("Trip", back_populates="driver", lazy="dynamic")

    def set_password(self, password):
        self.password_hash = generate_password_hash(password)

    def check_password(self, password):
        return check_password_hash(self.password_hash, password)

    @property
    def is_manager(self):
        return self.role == ROLE_MANAGER

    @property
    def is_driver(self):
        return self.role == ROLE_DRIVER

    def to_dict(self, include_truck=True):
        data = {
            "id": self.id,
            "name": self.name,
            "email": self.email,
            "phone": self.phone,
            "role": self.role,
            "is_active": self.is_active,
            "avatar_url": self.avatar_url,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
        if include_truck:
            data["truck"] = self.truck.to_dict(include_driver=False) if self.truck else None
        return data

    def __repr__(self):
        return f"<User {self.email} ({self.role})>"


class Truck(db.Model):
    """A vehicle in the fleet."""

    __tablename__ = "trucks"

    id = db.Column(db.Integer, primary_key=True)
    reg_number = db.Column(db.String(20), unique=True, nullable=False, index=True)
    name = db.Column(db.String(120), nullable=True)  # e.g. "Tata Tipper"
    make = db.Column(db.String(80), nullable=True)
    status = db.Column(db.String(20), nullable=False, default="active")  # active|inactive
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    driver_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=True)
    driver = db.relationship(
        "User", back_populates="truck", foreign_keys=[driver_id]
    )
    trips = db.relationship("Trip", back_populates="truck", lazy="dynamic")

    def to_dict(self, include_driver=True):
        data = {
            "id": self.id,
            "reg_number": self.reg_number,
            "name": self.name,
            "make": self.make,
            "status": self.status,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
        if include_driver:
            data["driver"] = (
                {"id": self.driver.id, "name": self.driver.name}
                if self.driver else None
            )
        return data

    def __repr__(self):
        return f"<Truck {self.reg_number}>"


class Trip(db.Model):
    """A logged trip: what was hauled, how much was earned and what it cost.

    The profit of a trip is the amount earned from the load minus every
    expense. Expenses are all optional and default to zero.
    """

    __tablename__ = "trips"

    id = db.Column(db.Integer, primary_key=True)
    driver_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    truck_id = db.Column(db.Integer, db.ForeignKey("trucks.id"), nullable=True)

    trip_date = db.Column(db.Date, nullable=False, default=date.today)
    trip_time = db.Column(db.Time, nullable=True)
    delivery_location = db.Column(db.String(150), nullable=False)
    material = db.Column(db.String(60), nullable=False, default="Sand")
    number_of_trips = db.Column(db.Integer, nullable=False, default=1)

    amount_earned = db.Column(db.Float, nullable=False, default=0.0)
    fuel_cost = db.Column(db.Float, nullable=False, default=0.0)
    cess_fee = db.Column(db.Float, nullable=False, default=0.0)
    loader_charges = db.Column(db.Float, nullable=False, default=0.0)
    mileage_fee = db.Column(db.Float, nullable=False, default=0.0)
    other_expenses = db.Column(db.Float, nullable=False, default=0.0)
    remarks = db.Column(db.String(255), nullable=True)

    status = db.Column(db.String(20), nullable=False, default=STATUS_PENDING)
    review_note = db.Column(db.String(255), nullable=True)
    reviewed_at = db.Column(db.DateTime, nullable=True)

    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    driver = db.relationship("User", back_populates="trips")
    truck = db.relationship("Truck", back_populates="trips")

    @property
    def total_expenses(self):
        return round(
            self.fuel_cost
            + self.cess_fee
            + self.loader_charges
            + self.mileage_fee
            + self.other_expenses,
            2,
        )

    @property
    def profit(self):
        return round(self.amount_earned - self.total_expenses, 2)

    def to_dict(self):
        return {
            "id": self.id,
            "driver_id": self.driver_id,
            "driver_name": self.driver.name if self.driver else None,
            "truck_id": self.truck_id,
            "truck_reg": self.truck.reg_number if self.truck else None,
            "date": self.trip_date.isoformat() if self.trip_date else None,
            "time": self.trip_time.strftime("%H:%M") if self.trip_time else None,
            "delivery_location": self.delivery_location,
            "material": self.material,
            "number_of_trips": self.number_of_trips,
            "amount_earned": round(self.amount_earned, 2),
            "fuel_cost": round(self.fuel_cost, 2),
            "cess_fee": round(self.cess_fee, 2),
            "loader_charges": round(self.loader_charges, 2),
            "mileage_fee": round(self.mileage_fee, 2),
            "other_expenses": round(self.other_expenses, 2),
            "total_expenses": self.total_expenses,
            "profit": self.profit,
            "remarks": self.remarks,
            "status": self.status,
            "review_note": self.review_note,
            "reviewed_at": self.reviewed_at.isoformat() if self.reviewed_at else None,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }

    def __repr__(self):
        return f"<Trip {self.id} {self.delivery_location} {self.status}>"


class Message(db.Model):
    """A chat message between a driver and the manager.

    ``driver_id`` identifies the conversation (there is one thread per driver).
    ``sender_id`` records who wrote the message so the UI can align bubbles.
    """

    __tablename__ = "messages"

    id = db.Column(db.Integer, primary_key=True)
    driver_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    sender_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False)
    body = db.Column(db.Text, nullable=False)
    is_read = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    driver = db.relationship("User", foreign_keys=[driver_id])
    sender = db.relationship("User", foreign_keys=[sender_id])

    def to_dict(self):
        return {
            "id": self.id,
            "driver_id": self.driver_id,
            "sender_id": self.sender_id,
            "sender_name": self.sender.name if self.sender else None,
            "sender_role": self.sender.role if self.sender else None,
            "body": self.body,
            "is_read": self.is_read,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }

    def __repr__(self):
        return f"<Message {self.id} from={self.sender_id}>"


class Notification(db.Model):
    """A lightweight in-app notification for a single user."""

    __tablename__ = "notifications"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    title = db.Column(db.String(120), nullable=False)
    body = db.Column(db.String(255), nullable=True)
    category = db.Column(db.String(30), nullable=False, default="info")
    is_read = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime, nullable=False, default=datetime.utcnow)

    user = db.relationship("User")

    def to_dict(self):
        return {
            "id": self.id,
            "user_id": self.user_id,
            "title": self.title,
            "body": self.body,
            "category": self.category,
            "is_read": self.is_read,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }

    def __repr__(self):
        return f"<Notification {self.id} user={self.user_id}>"


def parse_time(value):
    """Parse a ``HH:MM`` (optionally with AM/PM) string into ``datetime.time``.

    Returns ``None`` for empty input; raises ``ValueError`` for bad input so the
    caller can convert it into an :class:`~app.utils.ApiError`.
    """
    if not value:
        return None
    value = value.strip()
    for fmt in ("%H:%M", "%I:%M %p", "%I:%M%p", "%H:%M:%S"):
        try:
            return datetime.strptime(value, fmt).time()
        except ValueError:
            continue
    raise ValueError(f"Unrecognised time format: {value!r}")


def parse_date(value):
    """Parse an ISO ``YYYY-MM-DD`` (or ``DD Mon YYYY``) date string."""
    if not value:
        return date.today()
    value = value.strip()
    for fmt in ("%Y-%m-%d", "%d %b %Y", "%d %B %Y", "%d/%m/%Y"):
        try:
            return datetime.strptime(value, fmt).date()
        except ValueError:
            continue
    raise ValueError(f"Unrecognised date format: {value!r}")
