"""Application factory for TrukMate.

Creating the app inside a factory keeps configuration flexible (development,
testing, production) and avoids import-time side effects. The factory wires up
extensions, registers blueprints, serves the bundled frontend and installs JSON
error handlers.
"""
import os

from flask import Flask, jsonify, send_from_directory

from config import config_by_name

from .extensions import cors, db, login_manager
from .utils import ApiError

# The standalone frontend lives next to the backend package.
FRONTEND_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "frontend")
)


def create_app(config_name=None):
    """Build and return a configured :class:`flask.Flask` application."""
    config_name = config_name or os.environ.get("FLASK_CONFIG", "default")

    app = Flask(__name__, instance_relative_config=True)
    app.config.from_object(config_by_name.get(config_name, config_by_name["default"]))

    os.makedirs(app.instance_path, exist_ok=True)
    _ensure_sqlite_dir(app)

    _init_extensions(app)
    _register_blueprints(app)
    _register_error_handlers(app)
    _register_frontend(app)

    return app


def _ensure_sqlite_dir(app):
    """Create the directory for a file based SQLite database if needed."""
    uri = app.config.get("SQLALCHEMY_DATABASE_URI", "")
    prefix = "sqlite:///"
    if uri.startswith(prefix):
        db_path = uri[len(prefix):]
        if db_path and db_path != ":memory:":
            os.makedirs(os.path.dirname(db_path), exist_ok=True)


def _init_extensions(app):
    db.init_app(app)
    login_manager.init_app(app)
    cors.init_app(
        app,
        resources={r"/api/*": {"origins": app.config.get("CORS_ORIGINS", "*")}},
        supports_credentials=True,
    )

    from .models import User

    @login_manager.user_loader
    def load_user(user_id):
        return db.session.get(User, int(user_id))

    @login_manager.unauthorized_handler
    def unauthorized():
        return jsonify({"error": "Authentication required.", "details": {}}), 401


def _register_blueprints(app):
    from .auth.routes import auth_bp
    from .dashboard.routes import dashboard_bp
    from .drivers.routes import drivers_bp
    from .messages.routes import messages_bp
    from .notifications.routes import notifications_bp
    from .trips.routes import trips_bp
    from .trucks.routes import trucks_bp

    app.register_blueprint(auth_bp, url_prefix="/api/auth")
    app.register_blueprint(trips_bp, url_prefix="/api/trips")
    app.register_blueprint(trucks_bp, url_prefix="/api/trucks")
    app.register_blueprint(drivers_bp, url_prefix="/api/drivers")
    app.register_blueprint(messages_bp, url_prefix="/api/messages")
    app.register_blueprint(notifications_bp, url_prefix="/api/notifications")
    app.register_blueprint(dashboard_bp, url_prefix="/api/dashboard")

    @app.route("/api/health")
    def health():
        return jsonify({"data": {"status": "ok"}})

    @app.route("/api/config")
    def public_config():
        return jsonify({"data": {"currency": app.config.get("CURRENCY", "KES")}})


def _register_error_handlers(app):
    """Install handlers that always return JSON for API style errors."""

    @app.errorhandler(ApiError)
    def handle_api_error(err):
        return jsonify({"error": err.message, "details": err.details}), err.status_code

    @app.errorhandler(400)
    def bad_request(err):
        return jsonify({"error": "Bad request.", "details": {}}), 400

    @app.errorhandler(404)
    def not_found(err):
        return jsonify({"error": "Resource not found.", "details": {}}), 404

    @app.errorhandler(500)
    def server_error(err):
        db.session.rollback()
        return jsonify({"error": "Internal server error.", "details": {}}), 500


def _register_frontend(app):
    """Serve the bundled static frontend from the same origin as the API."""

    @app.route("/")
    def index():
        return send_from_directory(FRONTEND_DIR, "index.html")

    @app.route("/<path:filename>")
    def static_files(filename):
        target = os.path.join(FRONTEND_DIR, filename)
        if os.path.isfile(target):
            return send_from_directory(FRONTEND_DIR, filename)
        return send_from_directory(FRONTEND_DIR, "index.html")
