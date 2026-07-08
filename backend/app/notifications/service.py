"""Helper for raising in-app notifications from other blueprints."""
from ..extensions import db
from ..models import Notification


def notify(user_id, title, body=None, category="info", commit=True):
    """Create a :class:`Notification` for ``user_id``.

    Set ``commit=False`` to batch the insert into the caller's transaction.
    """
    note = Notification(user_id=user_id, title=title, body=body, category=category)
    db.session.add(note)
    if commit:
        db.session.commit()
    return note
