"""In-app notification endpoints for the signed-in user."""
from flask import Blueprint
from flask_login import current_user, login_required

from ..extensions import db
from ..models import Notification
from ..utils import ApiError, ok

notifications_bp = Blueprint("notifications", __name__)


@notifications_bp.get("")
@login_required
def list_notifications():
    notes = (
        Notification.query.filter_by(user_id=current_user.id)
        .order_by(Notification.created_at.desc())
        .limit(50)
        .all()
    )
    unread = Notification.query.filter_by(
        user_id=current_user.id, is_read=False
    ).count()
    return ok([n.to_dict() for n in notes], unread=unread)


@notifications_bp.post("/<int:note_id>/read")
@login_required
def mark_read(note_id):
    note = db.session.get(Notification, note_id)
    if note is None or note.user_id != current_user.id:
        raise ApiError("Notification not found.", 404)
    note.is_read = True
    db.session.commit()
    return ok(note.to_dict())


@notifications_bp.post("/read-all")
@login_required
def mark_all_read():
    Notification.query.filter_by(user_id=current_user.id, is_read=False).update(
        {"is_read": True}
    )
    db.session.commit()
    return ok({"message": "All notifications marked as read."})
