"""Messaging endpoints: one chat thread per driver, with the manager."""
from flask import Blueprint, request
from flask_login import current_user, login_required

from ..extensions import db
from ..models import Message, User
from ..notifications.service import notify
from ..utils import ApiError, ok, require_fields

messages_bp = Blueprint("messages", __name__)


def _resolve_thread(driver_id):
    """Validate access and return the driver whose thread is being accessed."""
    if current_user.is_driver:
        # Drivers only ever access their own thread.
        return current_user
    if not driver_id:
        raise ApiError("driver_id is required.", 400)
    driver = db.session.get(User, int(driver_id))
    if driver is None or not driver.is_driver:
        raise ApiError("Driver not found.", 404)
    return driver


@messages_bp.get("/threads")
@login_required
def list_threads():
    """Manager only: list drivers with a preview of their latest message."""
    if not current_user.is_manager:
        raise ApiError("Only the manager can list threads.", 403)

    threads = []
    for driver in User.query.filter_by(role="driver").order_by(User.name.asc()).all():
        last = (
            Message.query.filter_by(driver_id=driver.id)
            .order_by(Message.created_at.desc())
            .first()
        )
        unread = Message.query.filter_by(
            driver_id=driver.id, is_read=False
        ).filter(Message.sender_id == driver.id).count()
        threads.append(
            {
                "driver": {"id": driver.id, "name": driver.name},
                "last_message": last.to_dict() if last else None,
                "unread": unread,
            }
        )
    # Most recently active threads first.
    threads.sort(
        key=lambda t: (t["last_message"] or {}).get("created_at") or "",
        reverse=True,
    )
    return ok(threads)


@messages_bp.get("")
@login_required
def get_messages():
    """Return the messages in a thread and mark incoming ones as read."""
    driver = _resolve_thread(request.args.get("driver_id", type=int))
    messages = (
        Message.query.filter_by(driver_id=driver.id)
        .order_by(Message.created_at.asc())
        .all()
    )

    # Mark messages authored by the *other* party as read.
    for m in messages:
        if not m.is_read and m.sender_id != current_user.id:
            m.is_read = True
    db.session.commit()

    return ok([m.to_dict() for m in messages])


@messages_bp.post("")
@login_required
def send_message():
    """Post a message into a thread."""
    data = request.get_json(silent=True) or {}
    require_fields(data, ["body"])
    driver = _resolve_thread(data.get("driver_id"))

    message = Message(
        driver_id=driver.id,
        sender_id=current_user.id,
        body=data["body"].strip(),
    )
    db.session.add(message)
    db.session.flush()

    # Notify the recipient.
    if current_user.is_manager:
        notify(driver.id, "New message", "You have a new message from your manager.",
               category="message", commit=False)
    else:
        for manager in User.query.filter_by(role="manager", is_active=True).all():
            notify(manager.id, "New message",
                   f"{current_user.name} sent you a message.",
                   category="message", commit=False)

    db.session.commit()
    return ok(message.to_dict(), 201)


@messages_bp.get("/unread-count")
@login_required
def unread_count():
    """Return how many unread messages are addressed to the current user."""
    if current_user.is_driver:
        count = (
            Message.query.filter_by(driver_id=current_user.id, is_read=False)
            .filter(Message.sender_id != current_user.id)
            .count()
        )
    else:
        count = (
            Message.query.filter_by(is_read=False)
            .filter(Message.sender_id != current_user.id)
            .join(User, Message.sender_id == User.id)
            .filter(User.role == "driver")
            .count()
        )
    return ok({"unread": count})
