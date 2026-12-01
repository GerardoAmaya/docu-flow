"""vendor canonical name and spending category

Revision ID: 0007
Revises: 0006

Dos columnas nuevas en invoices, las dos nullable:

- vendor_canonical: el nombre bajo el que se agrupan las variantes de un
  mismo proveedor ("Ferretería El Constructor" y "Ferreteria El
  Constructor, S.A. de C.V."). vendor_name sigue guardando lo que se leyo.
- category: categoria de gasto de una lista fija. NULL = sin clasificar.

Las facturas existentes se llenan con scripts/backfill_vendors_categories.py;
mientras tanto los reportes agrupan por COALESCE(vendor_canonical,
vendor_name) y nada se pierde.
"""

import sqlalchemy as sa

from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("invoices", sa.Column("vendor_canonical", sa.String(512)))
    op.add_column("invoices", sa.Column("category", sa.String(32)))
    op.create_index("ix_invoices_vendor_canonical", "invoices", ["vendor_canonical"])
    op.create_index("ix_invoices_category", "invoices", ["category"])


def downgrade() -> None:
    op.drop_index("ix_invoices_category", table_name="invoices")
    op.drop_index("ix_invoices_vendor_canonical", table_name="invoices")
    op.drop_column("invoices", "category")
    op.drop_column("invoices", "vendor_canonical")
