import { ConflictException, ForbiddenException } from '@nestjs/common';
import { MaintenanceSchedule, MaintenanceStatus } from '@prisma/client';
import { applyWorkOrderWorkflow } from './work-order-workflow';

const mechanic = {
  sub: 'mechanic-1',
  name: 'Test Mechanic',
  email: 'mechanic@example.invalid',
  system: 'VMMS',
  roles: [{ role: 'MECHANIC', system: 'VMMS' }],
};

const repairHold = {
  state: 'BLOCKED',
  repairTickets: [{ id: 'repair-1', number: 'VR-100' }],
};

const scheduleFixture = {
  id: 'schedule-1',
  vehicleId: 'TRUCK-1',
  assignedMechanicId: mechanic.sub,
  status: MaintenanceStatus.IN_PROGRESS,
  startDate: new Date('2026-01-01T00:00:00.000Z'),
  workOrderProgress: {
    executionItems: [{ id: 'item-1', status: 'checked', note: 'Saved' }],
    maintenanceRepairHold: repairHold,
  },
};
const schedule = scheduleFixture as unknown as MaintenanceSchedule;

describe('independent repair hold workflow', () => {
  it('blocks stale mechanic saves while a repair is open', () => {
    expect(() =>
      applyWorkOrderWorkflow(
        schedule,
        { maintenanceRemarks: 'Attempted edit' },
        'SAVE',
        mechanic,
      ),
    ).toThrow(ConflictException);
  });

  it('requires every repair to close before resume', () => {
    expect(() =>
      applyWorkOrderWorkflow(schedule, {}, 'RESUME', mechanic),
    ).toThrow(ConflictException);
  });

  it('only lets the assigned mechanic explicitly resume a ready work order', () => {
    const readySchedule = {
      ...scheduleFixture,
      workOrderProgress: {
        ...scheduleFixture.workOrderProgress,
        maintenanceRepairHold: {
          state: 'READY_TO_RESUME',
          repairTickets: [],
        },
      },
    } as unknown as MaintenanceSchedule;

    expect(() =>
      applyWorkOrderWorkflow(readySchedule, {}, 'RESUME', {
        ...mechanic,
        sub: 'another-mechanic',
      }),
    ).toThrow(ForbiddenException);

    const resumed = applyWorkOrderWorkflow(
      readySchedule,
      {},
      'RESUME',
      mechanic,
    );

    expect(resumed.status).toBe(MaintenanceStatus.IN_PROGRESS);
    expect(resumed.progress.maintenanceRepairHold).toBeUndefined();
    expect(resumed.progress.executionItems).toEqual([
      { id: 'item-1', status: 'checked', note: 'Saved' },
    ]);
  });

  it('requires resume before edits after repair closure', () => {
    const readySchedule = {
      ...scheduleFixture,
      workOrderProgress: {
        ...scheduleFixture.workOrderProgress,
        maintenanceRepairHold: {
          state: 'READY_TO_RESUME',
          repairTickets: [],
        },
      },
    } as unknown as MaintenanceSchedule;

    expect(() =>
      applyWorkOrderWorkflow(readySchedule, {}, 'SAVE', mechanic),
    ).toThrow(ConflictException);
  });
});
