ALTER TABLE "maintenance_costing_export_audit"
  DROP CONSTRAINT "maintenance_costing_export_audit_format_check";

ALTER TABLE "maintenance_costing_export_audit"
  ADD COLUMN "report_view" VARCHAR(30) NOT NULL DEFAULT 'COSTING',
  ADD COLUMN "filters" JSONB,
  ADD CONSTRAINT "maintenance_costing_export_audit_format_check"
    CHECK ("format" IN ('PDF', 'XLSX', 'XLS', 'CSV')),
  ADD CONSTRAINT "maintenance_costing_export_audit_report_view_check"
    CHECK ("report_view" IN ('COSTING', 'MAINTENANCE_REPORT'));
