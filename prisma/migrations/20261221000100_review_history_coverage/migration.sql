INSERT INTO workflow_history_events (
  id,
  subject_type,
  subject_id,
  event_type,
  actor_id,
  actor_email,
  actor_role,
  reason,
  from_status,
  to_status,
  details,
  created_at
)
SELECT
  gen_random_uuid(),
  'MAINTENANCE_CANCELLATION',
  request.id,
  'REQUESTED',
  request.actor_id,
  request.actor_email,
  request.actor_role,
  request.reason,
  request.previous_status::text,
  request.review_status::text,
  jsonb_build_object(
    'vehiclePlate', schedule."vehicleId",
    'workOrderNumber', COALESCE(schedule.work_order_number, schedule.title),
    'requestType', CASE
      WHEN schedule.log_number IS NOT NULL THEN 'MAINTENANCE_LOG_VOID'
      ELSE 'SCHEDULE_CANCELLATION'
    END
  ),
  request.created_at
FROM maintenance_schedule_cancellations request
JOIN maintenance_schedules schedule ON schedule.id = request.schedule_id
WHERE NOT EXISTS (
  SELECT 1
  FROM workflow_history_events history
  WHERE history.subject_type = 'MAINTENANCE_CANCELLATION'
    AND history.subject_id = request.id
    AND history.event_type = 'REQUESTED'
);

INSERT INTO workflow_history_events (
  id,
  subject_type,
  subject_id,
  event_type,
  actor_id,
  actor_email,
  actor_role,
  reason,
  from_status,
  to_status,
  details,
  created_at
)
SELECT
  gen_random_uuid(),
  'MAINTENANCE_CANCELLATION',
  request.id,
  request.review_status::text,
  request.reviewed_by_id,
  request.reviewed_by_email,
  'ADMIN',
  request.review_reason,
  'PENDING',
  request.review_status::text,
  jsonb_build_object(
    'vehiclePlate', schedule."vehicleId",
    'workOrderNumber', COALESCE(schedule.work_order_number, schedule.title),
    'requestType', CASE
      WHEN schedule.log_number IS NOT NULL THEN 'MAINTENANCE_LOG_VOID'
      ELSE 'SCHEDULE_CANCELLATION'
    END,
    'requestReason', request.reason,
    'previousScheduleStatus', request.previous_status::text
  ),
  request.reviewed_at
FROM maintenance_schedule_cancellations request
JOIN maintenance_schedules schedule ON schedule.id = request.schedule_id
WHERE request.reviewed_at IS NOT NULL
  AND request.review_status IN ('APPROVED', 'REJECTED')
  AND NOT EXISTS (
    SELECT 1
    FROM workflow_history_events history
    WHERE history.subject_type = 'MAINTENANCE_CANCELLATION'
      AND history.subject_id = request.id
      AND history.event_type = request.review_status::text
  );

INSERT INTO workflow_history_events (
  id,
  subject_type,
  subject_id,
  event_type,
  actor_id,
  actor_email,
  actor_role,
  reason,
  to_status,
  details,
  created_at
)
SELECT
  gen_random_uuid(),
  'FUEL_VOID_REQUEST',
  request.id,
  'REQUESTED',
  request.actor_id,
  request.actor_email,
  request.actor_role,
  request.reason,
  request.review_status,
  jsonb_build_object(
    'vehiclePlate', vehicle.plate_number,
    'fuelEntryId', entry.id,
    'entryDate', entry.entry_date::text
  ),
  request.created_at
FROM fuel_change_requests request
JOIN fuel_fill_ups entry ON entry.id = request.fill_up_id
JOIN vehicles vehicle ON vehicle.id = entry.vehicle_id
WHERE request.kind = 'VOID'
  AND NOT EXISTS (
    SELECT 1
    FROM workflow_history_events history
    WHERE history.subject_type = 'FUEL_VOID_REQUEST'
      AND history.subject_id = request.id
      AND history.event_type = 'REQUESTED'
  );

INSERT INTO workflow_history_events (
  id,
  subject_type,
  subject_id,
  event_type,
  actor_id,
  actor_email,
  actor_role,
  reason,
  from_status,
  to_status,
  details,
  created_at
)
SELECT
  gen_random_uuid(),
  'FUEL_VOID_REQUEST',
  request.id,
  request.review_status,
  request.reviewed_by_id,
  request.reviewed_by_email,
  'ADMIN',
  request.review_reason,
  'PENDING',
  request.review_status,
  jsonb_build_object(
    'vehiclePlate', vehicle.plate_number,
    'fuelEntryId', entry.id,
    'entryDate', entry.entry_date::text,
    'requestReason', request.reason
  ),
  request.reviewed_at
FROM fuel_change_requests request
JOIN fuel_fill_ups entry ON entry.id = request.fill_up_id
JOIN vehicles vehicle ON vehicle.id = entry.vehicle_id
WHERE request.kind = 'VOID'
  AND request.reviewed_at IS NOT NULL
  AND request.review_status IN ('APPROVED', 'REJECTED')
  AND NOT EXISTS (
    SELECT 1
    FROM workflow_history_events history
    WHERE history.subject_type = 'FUEL_VOID_REQUEST'
      AND history.subject_id = request.id
      AND history.event_type = request.review_status
  );
