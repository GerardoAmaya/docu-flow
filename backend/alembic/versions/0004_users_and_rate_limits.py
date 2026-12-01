"""users, rate limit buckets, and llm_calls.user_id

Revision ID: 0004
Revises: 0003

Reemplaza la contrasena compartida por cuentas de Google con lista de acceso,
y agrega el contador de topes de uso del demo.
"""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", UUID(as_uuid=True), primary_key=True),
        sa.Column("email", sa.String(320), nullable=False, unique=True),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("display_name", sa.String(128)),
        sa.Column("picture_url", sa.String(500)),
        sa.Column("is_active", sa.Boolean, nullable=False, server_default="true"),
        sa.Column("last_login_at", sa.DateTime(timezone=True)),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint("role IN ('admin', 'reviewer', 'demo')", name="ck_users_role"),
    )
    op.create_table(
        "rate_limit_buckets",
        sa.Column("scope", sa.String(64), primary_key=True),
        sa.Column("key", sa.String(128), primary_key=True),
        sa.Column("window_start", sa.DateTime(timezone=True), primary_key=True),
        sa.Column("count", sa.Integer, nullable=False, server_default="0"),
    )
    op.add_column(
        "llm_calls",
        sa.Column(
            "user_id", UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL")
        ),
    )
    op.create_index("ix_llm_calls_user_id", "llm_calls", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_llm_calls_user_id", table_name="llm_calls")
    op.drop_column("llm_calls", "user_id")
    op.drop_table("rate_limit_buckets")
    op.drop_table("users")
