"""flag empty required fields for review

Revision ID: 0005
Revises: 0004

Aplica a los documentos ya procesados la regla nueva: un campo obligatorio
(NIT del proveedor, numero de factura, total) que vino vacio va a revision.
Sin esto habria que reprocesar todo, pagando tokens, solo para recalcular
una bandera que ya se puede deducir de lo guardado.

No toca campos que una persona ya reviso. El downgrade no deshace nada: no
hay forma de distinguir estas marcas de las que puso el pipeline.
"""

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

REQUIRED = ("vendor_tax_id", "invoice_number", "total")


def upgrade() -> None:
    op.execute(
        f"""
        UPDATE extracted_fields
        SET needs_review = true
        WHERE field_name IN {REQUIRED}
          AND value_text IS NULL
          AND corrected_value IS NULL
          AND reviewed_at IS NULL
        """
    )
    op.execute(
        """
        UPDATE documents
        SET status = 'needs_review'
        WHERE status = 'completed'
          AND id IN (SELECT document_id FROM extracted_fields WHERE needs_review)
        """
    )


def downgrade() -> None:
    pass
