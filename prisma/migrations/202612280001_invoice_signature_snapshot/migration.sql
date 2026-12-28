-- Store an immutable signature reference snapshot when an invoice is signed,
-- so later signature changes never alter already-signed invoices.
ALTER TABLE "billing_records" ADD COLUMN IF NOT EXISTS "signed_signature_image" TEXT;
