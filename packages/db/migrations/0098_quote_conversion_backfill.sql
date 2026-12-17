-- Data migration: quotations already turned into orders here keep the same exemption from the send price check.
UPDATE "sales_order" SET "converted_from_quote" = true
WHERE "id"::text IN (SELECT "detail"->>'orderId' FROM "audit_log" WHERE "action" = 'order.converted');
