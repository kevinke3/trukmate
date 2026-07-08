"""Seed the database with demo data for TrukMate.

Running this script drops and recreates every table, then loads a manager, a
few drivers, trucks and a spread of trips/messages that mirror the product
mock-ups. It is safe to run repeatedly (it resets the database each time).

Usage (from the ``backend`` directory, with the venv active)::

    python seed.py
"""
import random
from datetime import date, datetime, time, timedelta

from app import create_app
from app.extensions import db
from app.models import (
    STATUS_APPROVED,
    STATUS_DECLINED,
    STATUS_PENDING,
    Message,
    Notification,
    Trip,
    Truck,
    User,
)

LOCATIONS = [
    "Mavoko Quarry", "Kitengela Site", "Athi River", "Nguluni Quarry",
    "Mlolongo", "Kikuyu Site", "Ruiru Depot", "Juja Yard",
]
MATERIALS = ["Sand", "Ballast", "Hardcore", "Other"]


def run():
    app = create_app("development")
    with app.app_context():
        db.drop_all()
        db.create_all()

        # ---- Users -------------------------------------------------------
        manager = User(name="James Otieno", email="manager@trukmate.test",
                       phone="+254700000001", role="manager")
        manager.set_password("manager123")

        john = User(name="John Mwangi", email="john@trukmate.test",
                    phone="+254700000002", role="driver")
        john.set_password("driver123")

        peter = User(name="Peter Kimani", email="peter@trukmate.test",
                     phone="+254700000003", role="driver")
        peter.set_password("driver123")

        mary = User(name="Mary Wanjiru", email="mary@trukmate.test",
                    phone="+254700000004", role="driver")
        mary.set_password("driver123")

        db.session.add_all([manager, john, peter, mary])
        db.session.flush()

        # ---- Trucks ------------------------------------------------------
        t1 = Truck(reg_number="KCM 123A", name="Tata Tipper", make="Tata",
                   status="active", driver_id=john.id)
        t2 = Truck(reg_number="KCM 456B", name="Isuzu Tipper", make="Isuzu",
                   status="active", driver_id=peter.id)
        t3 = Truck(reg_number="KDA 789C", name="Scania Tipper", make="Scania",
                   status="active", driver_id=mary.id)
        db.session.add_all([t1, t2, t3])
        db.session.flush()

        drivers = [(john, t1), (peter, t2), (mary, t3)]

        # ---- Trips that mirror the mock-up "recent trips" ---------------
        seed_trips = [
            # driver, truck, days_ago, location, material, n, earned,
            #   fuel, cess, loader, mileage, other, status, remarks
            (john, t1, 0, "Mavoko Quarry", "Sand", 3, 18000,
             6500, 500, 2000, 1500, 300, STATUS_PENDING, "Smooth trip. No issues."),
            (john, t1, 1, "Kitengela Site", "Ballast", 4, 22000,
             8000, 600, 2500, 1800, 500, STATUS_APPROVED, "All deliveries on time."),
            (peter, t2, 2, "Athi River", "Hardcore", 2, 15000,
             5000, 400, 2000, 1200, 400, STATUS_APPROVED, ""),
            (john, t1, 3, "Nguluni Quarry", "Sand", 3, 12000,
             7000, 500, 2500, 2000, 1200, STATUS_DECLINED,
             "Expenses too high, please review."),
        ]

        for (drv, trk, days_ago, loc, material, n, earned,
             fuel, cess, loader, mileage, other, status, remarks) in seed_trips:
            trip = Trip(
                driver_id=drv.id, truck_id=trk.id,
                trip_date=date.today() - timedelta(days=days_ago),
                trip_time=time(8 + days_ago % 4, 45),
                delivery_location=loc, material=material, number_of_trips=n,
                amount_earned=earned, fuel_cost=fuel, cess_fee=cess,
                loader_charges=loader, mileage_fee=mileage, other_expenses=other,
                remarks=remarks or None, status=status,
            )
            if status != STATUS_PENDING:
                trip.reviewed_at = datetime.utcnow()
                trip.review_note = remarks if status == STATUS_DECLINED else None
            db.session.add(trip)

        # ---- A spread of historical approved trips for the charts -------
        random.seed(42)
        today = date.today()
        for month_offset in range(0, 7):  # current + 6 previous months
            base = today.replace(day=15)
            for _ in range(random.randint(4, 9)):
                drv, trk = random.choice(drivers)
                d = base - timedelta(days=month_offset * 30 + random.randint(0, 25))
                material = random.choices(
                    MATERIALS, weights=[45, 25, 15, 15]
                )[0]
                n = random.randint(1, 5)
                earned = random.choice([12000, 15000, 18000, 22000, 26000])
                fuel = random.randint(4000, 9000)
                trip = Trip(
                    driver_id=drv.id, truck_id=trk.id, trip_date=d,
                    trip_time=time(random.randint(7, 15), random.choice([0, 15, 30, 45])),
                    delivery_location=random.choice(LOCATIONS),
                    material=material, number_of_trips=n,
                    amount_earned=earned, fuel_cost=fuel,
                    cess_fee=random.choice([400, 500, 600]),
                    loader_charges=random.choice([1500, 2000, 2500]),
                    mileage_fee=random.randint(1000, 2200),
                    other_expenses=random.choice([0, 300, 500]),
                    status=STATUS_APPROVED,
                    reviewed_at=datetime.utcnow(),
                )
                db.session.add(trip)

        # ---- Messages (manager <-> John) --------------------------------
        convo = [
            (manager, "Good morning John, Please ensure all trips are submitted on time."),
            (john, "Good morning sir, Yes noted. I will."),
            (manager, "Great job yesterday. Keep it up!"),
            (john, "Thank you sir."),
        ]
        base_ts = datetime.utcnow() - timedelta(hours=2)
        for i, (sender, body) in enumerate(convo):
            db.session.add(Message(
                driver_id=john.id, sender_id=sender.id, body=body,
                is_read=True, created_at=base_ts + timedelta(minutes=i * 3),
            ))

        # ---- Notifications ----------------------------------------------
        db.session.add_all([
            Notification(user_id=john.id, title="Trip approved",
                         body="Your Ballast trip to Kitengela Site was approved.",
                         category="trip"),
            Notification(user_id=john.id, title="New message",
                         body="You have a new message from your manager.",
                         category="message"),
            Notification(user_id=manager.id, title="New trip submitted",
                         body="John Mwangi logged a Sand trip to Mavoko Quarry.",
                         category="trip"),
        ])

        db.session.commit()

        print("Seed complete.")
        print("  Manager: manager@trukmate.test / manager123")
        print("  Driver : john@trukmate.test / driver123")
        print("  Driver : peter@trukmate.test / driver123")
        print("  Driver : mary@trukmate.test / driver123")
        print(f"  Trips  : {Trip.query.count()}")


if __name__ == "__main__":
    run()
