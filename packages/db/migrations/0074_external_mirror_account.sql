-- Data only (ORD-ALL). The disabled technical account that owns the orders mirrored from Sankhya (origin 'erp').
-- It exists here, with a fixed id, because the worker role has no access to the account table (least privilege):
-- the mirror only references the id. Cannot open a session: unusable hash, status disabled, no seller link.
-- Rollback (manual, only after the mirrored orders are gone): DELETE FROM "account" WHERE "id" = '019b0000-0000-7000-8000-00000000e501';
INSERT INTO "account" ("id", "email", "display_name", "password_hash", "role", "status")
VALUES ('019b0000-0000-7000-8000-00000000e501', 'espelho-sankhya@sistema.invalid', 'Espelho Sankhya', '!', 'technical', 'disabled')
ON CONFLICT DO NOTHING;
