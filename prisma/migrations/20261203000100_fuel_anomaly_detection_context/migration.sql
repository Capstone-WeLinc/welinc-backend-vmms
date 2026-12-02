ALTER TABLE "fuel_anomalies"
  ADD COLUMN "threshold_percent" DECIMAL(5,2),
  ADD COLUMN "baseline_samples" INTEGER;
