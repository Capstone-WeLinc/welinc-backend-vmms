import { BadRequestException } from '@nestjs/common';
import {
  MaintenanceApprovalStatus,
  MaintenanceSchedule,
  MaintenanceStatus,
} from '@prisma/client';
import { PrismaService } from '../../../shared/prisma.service';
import { VrmsRepairReferralsService } from '../integrations/vrms/vrms-repair-referrals.service';
import { MaintenanceSchedulesService } from './maintenance-schedules.service';
import { applyWorkOrderWorkflow } from './work-order-workflow';

const actor = {
  sub: 'mechanic-1',
  name: 'Test Mechanic',
  email: 'mechanic@example.invalid',
  system: 'VMMS',
  roles: [{ role: 'MECHANIC', system: 'VMMS' }],
};
const assigned = [
  { id: 'oil', text: 'Inspect oil' },
  { id: 'brakes', text: 'Inspect brakes' },
];
const checked = assigned.map((item) => ({
  id: item.id,
  label: item.text,
  status: 'checked',
}));
const schedule = {
  id: 'schedule-1',
  vehicleId: 'ABC123',
  status: MaintenanceStatus.IN_PROGRESS,
  startDate: new Date(),
  assignedMechanicId: actor.sub,
  assignedMechanic: 'Mechanic One',
  chiefMechanicId: 'chief-1',
  odometerReading: 1200,
  checklistTemplateId: 'template-1',
  updatedAt: new Date(),
  workOrderProgress: {},
} as MaintenanceSchedule;

function rejection(items: unknown, required = assigned): Record<string, any> {
  try {
    applyWorkOrderWorkflow(
      schedule,
      { executionItems: items },
      'SUBMIT',
      actor,
      required,
    );
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const response = (error as BadRequestException).getResponse();
    expect(typeof response).toBe('object');
    return response as Record<string, any>;
  }
  throw new Error('Expected submission to be rejected');
}

describe('checklist completion requirement', () => {
  it.each(['notChecked', 'pending', 'unknown', undefined])(
    'rejects %s and identifies the assigned item',
    (status) => {
      const error = rejection([
        checked[0],
        { id: 'brakes', label: 'Spoofed label', status },
      ]);
      expect(error.code).toBe('INCOMPLETE_CHECKLIST');
      expect(error.incompleteItems).toEqual([
        { id: 'brakes', label: 'Inspect brakes' },
      ]);
      expect(error.message).toContain('Inspect brakes');
      expect(error.message).not.toContain('Spoofed label');
    },
  );

  it('lists missing and unfinished items together', () => {
    expect(
      rejection([{ id: 'oil', status: 'notChecked' }]).incompleteItems,
    ).toEqual([
      { id: 'oil', label: 'Inspect oil' },
      { id: 'brakes', label: 'Inspect brakes' },
    ]);
  });

  it.each([undefined, null, [], {}, [null]])(
    'rejects malformed or empty execution data: %p',
    (items) => {
      expect(rejection(items).incompleteItems).toHaveLength(2);
    },
  );

  it('rejects substituted and duplicate IDs', () => {
    expect(
      rejection([checked[0], { id: 'fake', status: 'checked' }])
        .incompleteItems,
    ).toEqual([{ id: 'brakes', label: 'Inspect brakes' }]);
    expect(
      rejection([checked[0], checked[0], checked[1]]).incompleteItems,
    ).toEqual([{ id: 'oil', label: 'Inspect oil' }]);
  });

  it('rejects additional unassigned items even when required items are complete', () => {
    expect(
      rejection([...checked, { id: 'fake', status: 'checked' }]).message,
    ).toMatch(/do not match/);
  });

  it('rejects an empty assigned checklist', () => {
    expect(rejection(checked, []).message).toMatch(
      /No checklist items are assigned/,
    );
  });

  it('moves fully checked work to Done for inspection', () => {
    const result = applyWorkOrderWorkflow(
      schedule,
      { executionItems: checked },
      'SUBMIT',
      actor,
      assigned,
    );
    expect(result.status).toBe(MaintenanceStatus.DONE);
    expect(result.progress.mechanicSubmitted).toBe(true);
    expect(result.progress.inspectionItems).toHaveLength(2);
    expect(schedule.status).toBe(MaintenanceStatus.IN_PROGRESS);
  });

  it('allows a mechanic to continue saving in-progress work after the daily overdue transition', () => {
    const overdueSchedule = {
      ...schedule,
      status: MaintenanceStatus.OVERDUE,
      workOrderProgress: {
        executionItems: checked,
        overdueFromStatus: MaintenanceStatus.IN_PROGRESS,
      },
    } as MaintenanceSchedule;
    const result = applyWorkOrderWorkflow(
      overdueSchedule,
      { executionItems: checked },
      'SAVE',
      actor,
    );
    expect(result.status).toBe(MaintenanceStatus.OVERDUE);
    expect(result.progress.overdueFromStatus).toBe(
      MaintenanceStatus.IN_PROGRESS,
    );
  });

  it('requires photos, but not parts details, for Changed items', () => {
    const executionItems = [checked[0], { ...checked[1], status: 'changed' }];
    expect(rejection(executionItems).message).toMatch(
      /Upload a photo for each changed item/,
    );
    const result = applyWorkOrderWorkflow(
      schedule,
      {
        executionItems,
        partDetails: {
          brakes: {
            attachments: [{ name: 'photo.jpg' }],
          },
        },
      },
      'SUBMIT',
      actor,
      assigned,
    );
    expect(result.status).toBe(MaintenanceStatus.DONE);
  });

  it('requires checklist-configured notes and photos during mechanic submission', () => {
    const requiredItems = [
      { ...assigned[0], requiresNote: true },
      { ...assigned[1], requiresPhoto: true },
    ];
    const submit = (note: string) =>
      applyWorkOrderWorkflow(
        schedule,
        {
          executionItems: checked.map((item) =>
            item.id === 'oil' ? { ...item, note } : item,
          ),
          partDetails: {},
        },
        'SUBMIT',
        actor,
        requiredItems,
      );

    expect(() => submit('')).toThrow('Inspect oil: add the required note.');
    expect(() => submit('Oil check recorded.')).toThrow(
      'Inspect brakes: upload the required photo.',
    );
  });

  it('allows incomplete drafts to be saved without marking them Done', () => {
    const result = applyWorkOrderWorkflow(
      schedule,
      {
        executionItems: [{ id: 'oil', status: 'notChecked' }],
      },
      'SAVE',
      actor,
    );
    expect(result.status).toBe(MaintenanceStatus.IN_PROGRESS);
    expect(result.progress.mechanicSubmitted).not.toBe(true);
  });
});

describe('inspection return workflow', () => {
  const chief = {
    sub: 'chief-1',
    name: 'Test Chief',
    email: 'chief@example.invalid',
    system: 'VMMS',
    roles: [{ role: 'CHIEF_MECHANIC', system: 'VMMS' }],
  };
  const reviewSchedule = {
    ...schedule,
    status: MaintenanceStatus.DONE,
    approvalStatus: MaintenanceApprovalStatus.UNVERIFIED,
    workOrderProgress: {
      workflowStatus: 'Done',
      mechanicSubmitted: true,
      executionItems: checked,
      inspectionItems: assigned.map((item) => ({
        id: item.id,
        label: item.text,
        status: 'pending',
      })),
    },
  } as MaintenanceSchedule;

  it('hands back what For Repair is about to clear, only on For Repair', () => {
    const partDetails = { oil: { partsUsed: 'Brake pad', quantity: 1 } };
    const review = {
      ...reviewSchedule,
      workOrderProgress: {
        ...(reviewSchedule.workOrderProgress as object),
        executionItems: [{ ...checked[0], note: 'Worn' }, checked[1]],
        partDetails,
        maintenanceRemarks: 'Checked the brakes.',
      },
    } as MaintenanceSchedule;
    const decide = (action: string, first: string) =>
      applyWorkOrderWorkflow(
        review,
        {
          inspectionItems: [
            { ...checked[0], status: first },
            { ...checked[1], status: 'pass' },
          ],
          inspectorRemarks: 'Seen.',
        },
        action,
        chief,
        assigned,
      );

    const repair = decide('REPAIR', 'fail');
    expect(repair.progress.partDetails).toEqual({});
    expect(repair.beforeRepair).toMatchObject({
      executionItems: [{ id: 'oil', note: 'Worn' }, expect.anything()],
      partDetails,
      maintenanceRemarks: 'Checked the brakes.',
    });
    expect(decide('REJECT', 'fail').beforeRepair).toBeUndefined();
  });

  it('keeps Failed and Not Checked separate and appends every review cycle', () => {
    const failed = applyWorkOrderWorkflow(
      reviewSchedule,
      {
        inspectionItems: [
          { ...checked[0], status: 'fail', note: 'Brake pad worn.' },
          { ...checked[1], status: 'pass' },
        ],
        inspectorRemarks: 'Replace the brake pad.',
      },
      'REPAIR',
      chief,
      assigned,
    );

    expect(failed.status).toBe(MaintenanceStatus.IN_PROGRESS);
    expect(failed.progress.approvalStatus).toBe('For Repair');
    expect(failed.progress.mechanicReturned).toBe(true);
    expect(failed.progress.mechanicSubmitted).toBe(false);
    expect(failed.progress.inspectionHistory).toEqual([
      expect.objectContaining({
        outcome: 'FAILED',
        remarks: 'Replace the brake pad.',
        actorId: chief.sub,
        items: expect.arrayContaining([
          expect.objectContaining({ id: 'oil', status: 'fail' }),
        ]),
      }),
    ]);

    const mechanicSchedule = {
      ...reviewSchedule,
      status: failed.status,
      workOrderProgress: failed.progress,
      approvalStatus: MaintenanceApprovalStatus.FOR_REPAIR,
    } as MaintenanceSchedule;
    const started = applyWorkOrderWorkflow(
      mechanicSchedule,
      {},
      'START',
      actor,
      assigned,
    );
    expect(started.progress.mechanicReturnedItemIds).toEqual(['oil']);
    const resubmitted = applyWorkOrderWorkflow(
      {
        ...reviewSchedule,
        status: started.status,
        workOrderProgress: started.progress,
        approvalStatus: MaintenanceApprovalStatus.UNVERIFIED,
      } as MaintenanceSchedule,
      // A repair decision returns only the failed checklist item to the mechanic.
      { executionItems: [checked[0]] },
      'SUBMIT',
      actor,
      assigned,
    );
    const unchecked = applyWorkOrderWorkflow(
      {
        ...reviewSchedule,
        status: resubmitted.status,
        workOrderProgress: resubmitted.progress,
        approvalStatus: MaintenanceApprovalStatus.UNVERIFIED,
      } as MaintenanceSchedule,
      {
        inspectionItems: [
          { ...checked[0], status: 'notChecked', note: 'Work is incomplete.' },
        ],
        inspectorRemarks: 'Finish the remaining maintenance before inspection.',
      },
      'RETURN',
      chief,
      assigned,
    );

    expect(unchecked.status).toBe(MaintenanceStatus.IN_PROGRESS);
    expect(unchecked.progress.workflowStatus).toBe('Returned');
    expect(unchecked.progress.approvalStatus).toBe('Rejected');
    expect(unchecked.progress.mechanicSubmitted).toBe(false);
    expect(unchecked.progress.inspectionHistory).toEqual([
      expect.objectContaining({
        outcome: 'FAILED',
        remarks: 'Replace the brake pad.',
      }),
      expect.objectContaining({
        outcome: 'NOT_CHECKED',
        remarks: 'Finish the remaining maintenance before inspection.',
        actorId: chief.sub,
      }),
    ]);
  });

  it('requires remarks for Failed and Not Checked outcomes', () => {
    for (const [action, status] of [
      ['REPAIR', 'fail'],
      ['RETURN', 'notChecked'],
    ]) {
      expect(() =>
        applyWorkOrderWorkflow(
          reviewSchedule,
          {
            inspectionItems: [
              { ...checked[0], status },
              { ...checked[1], status: 'pass' },
            ],
            inspectorRemarks: ' ',
          },
          action,
          chief,
          assigned,
        ),
      ).toThrow('Add inspection remarks');
    }
  });

  it('allows a failed item to follow the normal return flow', () => {
    const result = applyWorkOrderWorkflow(
      reviewSchedule,
      {
        inspectionItems: [
          { ...checked[0], status: 'fail', note: 'Needs another check.' },
          { ...checked[1], status: 'notChecked' },
        ],
        inspectorRemarks: 'Finish the unchecked item before review.',
      },
      'RETURN',
      chief,
      assigned,
    );

    expect(result.progress.workflowStatus).toBe('Returned');
    expect(result.progress.mechanicReturnedItemIds).toEqual(['brakes']);
  });

  it('does not allow approval when any item is Not Checked', () => {
    expect(() =>
      applyWorkOrderWorkflow(
        reviewSchedule,
        {
          inspectionItems: [
            { ...checked[0], status: 'notChecked' },
            { ...checked[1], status: 'pass' },
          ],
          inspectorRemarks: 'Work remains incomplete.',
        },
        'APPROVE',
        chief,
        assigned,
      ),
    ).toThrow('Every inspection item must pass');
  });

  it('does not allow the mechanic to issue the chief mechanic return action', () => {
    expect(() =>
      applyWorkOrderWorkflow(reviewSchedule, {}, 'RETURN', actor, assigned),
    ).toThrow('Only the assigned chief mechanic can approve completion.');
  });
});

describe('submission through MaintenanceSchedulesService', () => {
  let service: MaintenanceSchedulesService;
  const prisma = {
    maintenanceSchedule: { findFirst: jest.fn(), update: jest.fn() },
    vrmsRepairIntegrationState: { findFirst: jest.fn() },
    checklistItem: { findMany: jest.fn() },
    vehicle: {
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    notification: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
  };
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.maintenanceSchedule.findFirst.mockResolvedValue({ ...schedule });
    prisma.vrmsRepairIntegrationState.findFirst.mockResolvedValue(null);
    prisma.maintenanceSchedule.update.mockImplementation(async ({ data }) => ({
      ...schedule,
      ...data,
    }));
    prisma.checklistItem.findMany.mockResolvedValue(assigned);
    prisma.vehicle.findFirst.mockResolvedValue({
      id: 'vehicle-1',
      status: 'UNDER_MAINTENANCE',
    });
    prisma.$transaction.mockImplementation(async (callback) =>
      callback(prisma),
    );
    prisma.$queryRaw.mockImplementation(async (query) =>
      query.join('').includes('FROM vehicles')
        ? [{ id: 'vehicle-1', status: 'UNDER_MAINTENANCE' }]
        : [{ logNumber: 'MLG-20261109-0001' }],
    );
    service = new MaintenanceSchedulesService(
      prisma as unknown as PrismaService,
    );
  });

  it('queues a repair referral in the transaction without delivering in the request', async () => {
    const referralId = 'c4b5a2e8-59c4-4c18-8bda-97e8df63f1c0';
    const reviewSchedule = {
      ...schedule,
      status: MaintenanceStatus.DONE,
      chiefMechanicId: 'chief-1',
      chiefMechanic: 'Chief One',
      workOrderProgress: {
        mechanicSubmitted: true,
        workflowStatus: 'Done',
        executionItems: [
          { id: 'oil', label: 'Inspect oil', status: 'checked' },
        ],
        inspectionItems: [{ id: 'oil', label: 'Inspect oil', status: 'fail' }],
      },
    } as MaintenanceSchedule;
    prisma.maintenanceSchedule.findFirst.mockResolvedValue(reviewSchedule);
    prisma.maintenanceSchedule.update.mockImplementation(async ({ data }) => ({
      ...reviewSchedule,
      ...data,
    }));
    const referrals = {
      createFromWorkOrder: jest.fn().mockResolvedValue({
        id: referralId,
        created: true,
      }),
      deliverOne: jest.fn().mockRejectedValue(new Error('Should not deliver')),
      getLatestForSchedule: jest.fn().mockResolvedValue({
        id: referralId,
        status: 'QUEUED',
      }),
    };
    const serviceWithReferrals = new MaintenanceSchedulesService(
      prisma as unknown as PrismaService,
      undefined,
      undefined,
      referrals as unknown as VrmsRepairReferralsService,
    );
    jest
      .spyOn(serviceWithReferrals as any, 'syncVehicleStatus')
      .mockResolvedValue(undefined);

    const result = await serviceWithReferrals.updateProgress(
      schedule.id,
      { action: 'REPAIR', inspectorRemarks: 'Brake issue found.' },
      {
        sub: 'chief-1',
        name: 'Test Chief',
        email: 'chief@example.invalid',
        system: 'VMMS',
        roles: [{ role: 'CHIEF_MECHANIC', system: 'VMMS' }],
      },
    );

    expect(referrals.createFromWorkOrder).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ status: MaintenanceStatus.IN_PROGRESS }),
      expect.objectContaining({
        inspectionItems: [{ id: 'oil', label: 'Inspect oil', status: 'fail' }],
      }),
      expect.objectContaining({
        executionItems: [expect.objectContaining({ id: 'oil' })],
      }),
    );
    expect(referrals.deliverOne).not.toHaveBeenCalled();
    expect(result.repairReferral).toEqual({ id: referralId, status: 'QUEUED' });
    expect(prisma.notification.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          userId: actor.sub,
          title: 'Work order transferred for repair',
          type: 'warning',
          category: 'MAINTENANCE',
          actionType: 'MAINTENANCE_SCHEDULE',
          actionTargetId: schedule.id,
          dedupeKey: `work-order-review:${schedule.id}:repair:${reviewSchedule.updatedAt.getTime()}:${actor.sub}`,
        }),
      ],
      skipDuplicates: true,
    });
  });

  it('checks the server checklist and never writes incomplete submissions', async () => {
    await expect(
      service.updateProgress(
        schedule.id,
        {
          action: 'SUBMIT',
          executionItems: [checked[0]],
        },
        actor,
      ),
    ).rejects.toThrow('Inspect brakes');
    expect(prisma.checklistItem.findMany).toHaveBeenCalledWith({
      where: { checklistTemplateId: 'template-1' },
      select: {
        id: true,
        text: true,
        requiresNote: true,
        requiresPhoto: true,
        measurementLabel: true,
        measurementUnit: true,
        measurementMinimum: true,
        measurementMaximum: true,
      },
      orderBy: { order: 'asc' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.maintenanceSchedule.update).not.toHaveBeenCalled();
    expect(prisma.vehicle.update).not.toHaveBeenCalled();
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('cannot bypass validation by omitting items and using saved incomplete progress', async () => {
    prisma.maintenanceSchedule.findFirst.mockResolvedValue({
      ...schedule,
      workOrderProgress: {
        executionItems: [{ id: 'oil', status: 'notChecked' }],
      },
    });
    await expect(
      service.updateProgress(schedule.id, { action: 'SUBMIT' }, actor),
    ).rejects.toThrow('Inspect oil');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a work order without an assigned template', async () => {
    prisma.maintenanceSchedule.findFirst.mockResolvedValue({
      ...schedule,
      checklistTemplateId: null,
    });
    await expect(
      service.updateProgress(
        schedule.id,
        { action: 'SUBMIT', executionItems: checked },
        actor,
      ),
    ).rejects.toThrow('No checklist is assigned');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('persists Done only after every assigned item is complete', async () => {
    const executionItems = [{ ...checked[0], status: 'changed' }, checked[1]];
    const result = await service.updateProgress(
      schedule.id,
      {
        action: 'SUBMIT',
        executionItems,
        maintenanceClass: 'PREVENTIVE',
        maintenanceRemarks: 'Completed oil and brake checks.',
        serviceOdometerReading: 12345,
        partDetails: {
          oil: {
            partsUsed: 'Oil filter',
            quantity: 2,
            materialCost: 125,
            attachments: [{ name: 'oil-filter.jpg' }],
          },
        },
      },
      actor,
    );
    expect(result.status).toBe(MaintenanceStatus.DONE);
    expect(prisma.maintenanceSchedule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: schedule.id,
          updatedAt: schedule.updatedAt,
        }),
        data: expect.objectContaining({ status: MaintenanceStatus.DONE }),
      }),
    );
    expect(prisma.maintenanceSchedule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ logNumber: 'MLG-20261109-0001' }),
      }),
    );
    expect(prisma.maintenanceSchedule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          odometerReading: 12345,
          partsCost: null,
        }),
      }),
    );
    expect(prisma.vehicle.update).not.toHaveBeenCalled();
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
    expect(result.logNumber).toBe('MLG-20261109-0001');
    expect(prisma.notification.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          userId: 'chief-1',
          title: 'Work order awaiting review',
          category: 'MAINTENANCE',
          actionType: 'MAINTENANCE_SCHEDULE',
          actionTargetId: schedule.id,
          dedupeKey: `work-order-submission:${schedule.id}:${schedule.updatedAt.getTime()}:chief-1`,
        }),
      ],
      skipDuplicates: true,
    });
  });

  it('returns unchecked inspections to the assigned mechanic and persists history', async () => {
    const inspectionSchedule = {
      ...schedule,
      status: MaintenanceStatus.DONE,
      approvalStatus: MaintenanceApprovalStatus.UNVERIFIED,
      chiefMechanicId: 'chief-1',
      chiefMechanic: 'Chief One',
      workOrderProgress: {
        workflowStatus: 'Done',
        mechanicSubmitted: true,
        executionItems: checked,
        inspectionItems: assigned.map((item) => ({
          id: item.id,
          label: item.text,
          status: 'pending',
        })),
      },
    } as MaintenanceSchedule;
    prisma.maintenanceSchedule.findFirst.mockResolvedValue(inspectionSchedule);
    prisma.maintenanceSchedule.update.mockImplementation(async ({ data }) => ({
      ...inspectionSchedule,
      ...data,
    }));
    jest
      .spyOn(service as any, 'syncVehicleStatus')
      .mockResolvedValue(undefined);

    const result = await service.updateProgress(
      schedule.id,
      {
        action: 'RETURN',
        inspectionItems: [
          { ...checked[0], status: 'notChecked', note: 'Work is incomplete.' },
          { ...checked[1], status: 'pass' },
        ],
        inspectorRemarks: 'Complete the unfinished maintenance.',
      },
      {
        sub: 'chief-1',
        name: 'Test Chief',
        email: 'chief@example.invalid',
        system: 'VMMS',
        roles: [{ role: 'CHIEF_MECHANIC', system: 'VMMS' }],
      },
    );

    expect(result.status).toBe(MaintenanceStatus.IN_PROGRESS);
    expect(result.workOrderProgress).toMatchObject({
      workflowStatus: 'Returned',
      approvalStatus: 'Rejected',
      mechanicSubmitted: false,
      inspectionHistory: [
        expect.objectContaining({
          outcome: 'NOT_CHECKED',
          remarks: 'Complete the unfinished maintenance.',
        }),
      ],
    });
    expect(prisma.maintenanceSchedule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: MaintenanceStatus.IN_PROGRESS,
          approvalStatus: MaintenanceApprovalStatus.REJECTED,
        }),
      }),
    );
    expect(prisma.notification.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            userId: actor.sub,
            title: 'Work order returned for additional maintenance',
          }),
        ],
      }),
    );
  });

  it('does not generate a second log number when a rejected work order is resubmitted', async () => {
    prisma.maintenanceSchedule.findFirst.mockResolvedValue({
      ...schedule,
      logNumber: 'MLG-20261101-0012',
    });
    prisma.maintenanceSchedule.update.mockImplementation(async ({ data }) => ({
      ...schedule,
      ...data,
      logNumber: 'MLG-20261101-0012',
    }));
    const result = await service.updateProgress(
      schedule.id,
      {
        action: 'SUBMIT',
        executionItems: checked,
        maintenanceClass: 'REPAIR',
        maintenanceRemarks: 'Replaced brake components.',
        serviceOdometerReading: 12345,
        laborCost: 500,
      },
      actor,
    );
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(prisma.$queryRaw.mock.calls[0][0].join('')).toContain('FOR UPDATE');
    expect(prisma.$queryRaw.mock.calls[1][0].join('')).toContain(
      'FROM vehicles',
    );
    expect(prisma.maintenanceSchedule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ logNumber: expect.anything() }),
      }),
    );
    expect(prisma.vehicle.updateMany).not.toHaveBeenCalled();
    expect(result.logNumber).toBe('MLG-20261101-0012');
  });

  it.each([
    [
      'odometer',
      { serviceOdometerReading: undefined },
      'Enter a valid odometer reading',
    ],
    [
      'description',
      { maintenanceRemarks: '  ' },
      'Describe the work performed',
    ],
  ])(
    'rejects a missing or invalid %s before writing',
    async (_field, override, expected) => {
      await expect(
        service.updateProgress(
          schedule.id,
          {
            action: 'SUBMIT',
            executionItems: checked,
            maintenanceClass: 'PREVENTIVE',
            maintenanceRemarks: 'Work done',
            serviceOdometerReading: 12345,
            laborCost: 100,
            ...override,
          },
          actor,
        ),
      ).rejects.toThrow(expected);
      expect(prisma.maintenanceSchedule.update).not.toHaveBeenCalled();
    },
  );
});
