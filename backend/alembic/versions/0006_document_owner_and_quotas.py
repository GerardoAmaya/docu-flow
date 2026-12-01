"""document owner, demo showcase, per-user quotas

Revision ID: 0006
Revises: 0005

Cada documento pasa a tener dueno, para que un revisor pruebe DocuFlow con
sus facturas sin ver las de nadie. Lo que ya existe se le asigna al primer
admin y queda en la vitrina del demo: era lo que el demo veia hasta hoy.

La unicidad del hash pasa a ser por dueno. Global, la segunda persona que
subiera la misma factura recibiria el documento de la primera.
"""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "documents",
        sa.Column(
            "owner_id",
            UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="RESTRICT"),
            nullable=True,
        ),
    )
    op.add_column(
        "documents",
        sa.Column("showcase", sa.Boolean, nullable=False, server_default="false"),
    )
    op.create_index("ix_documents_owner_id", "documents", ["owner_id"])
    op.create_index("ix_documents_showcase", "documents", ["showcase"])

    # El admin mas antiguo: en produccion, quien sembro ADMIN_EMAILS primero.
    # Sin admins (una base nueva) no hay documentos que asignar.
    op.execute(
        """
        UPDATE documents
        SET owner_id = (
                SELECT id FROM users
                WHERE role = 'admin' AND is_active
                ORDER BY created_at, email
                LIMIT 1
            ),
            showcase = true
        """
    )

    op.drop_constraint("documents_content_hash_key", "documents", type_="unique")
    op.create_index("ix_documents_content_hash", "documents", ["content_hash"])
    op.create_unique_constraint(
        "uq_documents_owner_hash", "documents", ["owner_id", "content_hash"]
    )

    op.add_column("users", sa.Column("max_documents", sa.Integer))
    op.add_column("users", sa.Column("chat_per_day", sa.Integer))


def downgrade() -> None:
    op.drop_column("users", "chat_per_day")
    op.drop_column("users", "max_documents")
    op.drop_constraint("uq_documents_owner_hash", "documents", type_="unique")
    op.drop_index("ix_documents_content_hash", table_name="documents")
    # Falla si hay duplicados entre duenos: deshacerlo perderia datos ajenos.
    op.create_unique_constraint("documents_content_hash_key", "documents", ["content_hash"])
    op.drop_index("ix_documents_showcase", table_name="documents")
    op.drop_index("ix_documents_owner_id", table_name="documents")
    op.drop_column("documents", "showcase")
    op.drop_column("documents", "owner_id")
