import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  MaintenanceSchedule,
  Prisma,
  VmmsRepairReferralSource,
  VmmsRepairReferralStatus,
} from '@prisma/client';
import { VRMS_REFERRAL_TOKENS } from '../../../../auth/verify';
import { PrismaService } from '../../../../shared/prisma.service';
import { VrmsRepairReferralsService } from './vrms-repair-referrals.service';

const referralId = 'c4b5a2e8-59c4-4c18-8bda-97e8df63f1c0';
const vehicleId = '5f90a0a9-7352-4e84-a972-52e27528d773';
const scheduleId = '23d53ff4-919c-4420-a7d3-83d077c2b93a';
const gatewayUrl = 'https://gateway.example.invalid';

describe('VrmsRepairReferralsService', () => {
  let module: TestingModule;
  let service: VrmsRepairReferralsService;
  let fetchMock: jest.SpyInstance;
  let prisma: {
    $transaction: jest.Mock;
    vmmsRepairReferral: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      findUnique: jest.Mock;
      create: jest.Mock;
      updateMany: jest.Mock;
      update: jest.Mock;
    };
    vehicle: { findFirst: jest.Mock };
  };
  let tokens: { withToken: jest.Mock };

  const schedule = {
    id: scheduleId,
    vehicleId: 'TGD 908',
    workOrderNumber: 'MLG-20261127-0001',
  } as MaintenanceSchedule;

  const payload = {
    referralId,
    vmmsVehicleId: vehicleId,
    vehiclePlate: 'TGD 908',
    maintenanceScheduleId: scheduleId,
    workOrderNumber: 'MLG-20261127-0001',
    odometerReading: 12345,
    findings: [
      {
        checklistItemId: 'item-1',
        label: 'Brake inspection',
        note: 'Wear beyond limits',
      },
    ],
    chiefMechanicRemarks: 'Refer to repair',
  };

  beforeEach(async () => {
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected VRMS request.'));
    prisma = {
      $transaction: jest.fn(),
      vmmsRepairReferral: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn(),
      },
      vehicle: { findFirst: jest.fn() },
    };
    tokens = {
      withToken: jest.fn((callback: (token: string) => Promise<unknown>) =>
        callback('referral-service-token'),
      ),
    };

    module = await Test.createTestingModule({
      providers: [
        VrmsRepairReferralsService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) =>
              key === 'SUITE_GATEWAY_INTERNAL_URL' ? `${gatewayUrl}/` : 24,
            ),
          },
        },
        { provide: VRMS_REFERRAL_TOKENS, useValue: tokens },
      ],
    }).compile();

    service = module.get(VrmsRepairReferralsService);
  });

  afterEach(async () => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    await module.close();
  });

  it('creates one referral with failed findings and the work-order odometer', async () => {
    const tx = {
      vmmsRepairReferral: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({
          id: vehicleId,
          plateNumber: 'TGD 908',
          odometer: 12000,
        }),
      },
    };

    const result = await service.createFromWorkOrder(
      tx as unknown as Prisma.TransactionClient,
      schedule,
      {
        serviceOdometerReading: 12345,
        inspectorRemarks: '  Refer to repair  ',
        inspectionItems: [
          {
            id: 'item-1',
            label: 'Brake inspection',
            status: 'fail',
            note: 'Wear beyond limits',
          },
          {
            id: 'item-2',
            label: 'Lights',
            status: 'pass',
            note: '',
          },
        ],
      },
    );

    expect(result).toEqual({ id: expect.any(String), created: true });
    const createCall = tx.vmmsRepairReferral.create.mock.calls[0][0];
    expect(createCall.data).toMatchObject({
      id: result.id,
      vehicleId,
      maintenanceScheduleId: scheduleId,
      workOrderNumber: schedule.workOrderNumber,
      status: VmmsRepairReferralStatus.QUEUED,
    });
    expect(createCall.data.requestPayload).toEqual({
      ...payload,
      referralId: result.id,
    });
  });

  it('adds the details of the work order as it was before For Repair', async () => {
    const itemId = '7d0f4f0e-1c55-4c0b-9d4a-1a2b3c4d5e6f';
    const bareId = '8d0f4f0e-1c55-4c0b-9d4a-1a2b3c4d5e6f';
    const photoId = '9d0f4f0e-1c55-4c0b-9d4a-1a2b3c4d5e6f';
    const videoId = 'ad0f4f0e-1c55-4c0b-9d4a-1a2b3c4d5e6f';
    const stored = (id: string, extension: string) => ({
      id,
      name: `brake.${extension}`,
      storageName: `work-orders/${scheduleId}/${id}.${extension}`,
    });
    const tx = {
      vmmsRepairReferral: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({
          id: vehicleId,
          plateNumber: 'TGD 908',
          odometer: 12000,
        }),
      },
      checklistTemplate: {
        findUnique: jest.fn().mockResolvedValue({
          type: 'Brake Inspection',
          version: 3,
          items: [
            {
              id: itemId,
              expectedResult: 'Pads above 3 mm',
              measurementLabel: 'Pad thickness',
              measurementUnit: 'mm',
              measurementMinimum: new Prisma.Decimal(3),
              measurementMaximum: null,
            },
          ],
        }),
      },
    };

    await service.createFromWorkOrder(
      tx as unknown as Prisma.TransactionClient,
      {
        ...schedule,
        title: 'Brake service',
        checklistTemplateId: 'template-1',
        priority: 'HIGH',
        assignedMechanic: 'M. Santos',
        chiefMechanic: 'C. Reyes',
        accountType: 'IN_HOUSE',
        outsourcedProvider: null,
        garageId: null,
      },
      {
        inspectionItems: [
          { id: itemId, label: 'Brakes', status: 'fail', note: 'Worn' },
          { id: bareId, label: 'Horn', status: 'fail', note: '' },
        ],
      },
      {
        executionItems: [
          { id: itemId, note: ' Squealing ', measurementValue: '2' },
        ],
        partDetails: {
          [itemId]: {
            partsUsed: 'Brake pad',
            quantity: 2,
            materialCost: 900,
            attachments: [
              stored(photoId, 'JPG'.toLowerCase()),
              stored(videoId, 'mp4'),
              { id: 'legacy', name: 'old.jpg' },
              'older.jpg',
            ],
          },
        },
        maintenanceRemarks: 'Pads replaced',
        inspectedAt: '2026-11-27T01:00:00.000Z',
      },
    );

    const sent =
      tx.vmmsRepairReferral.create.mock.calls[0][0].data.requestPayload;
    expect(sent.findings).toStrictEqual([
      {
        checklistItemId: itemId,
        label: 'Brakes',
        note: 'Worn',
        mechanicNote: 'Squealing',
        expectedResult: 'Pads above 3 mm',
        measurement: {
          label: 'Pad thickness',
          unit: 'mm',
          value: 2,
          min: 3,
          max: null,
        },
        partsUsed: 'Brake pad',
        quantity: '2',
      },
      { checklistItemId: bareId, label: 'Horn', note: '' },
    ]);
    expect(sent.photos).toEqual([
      { photoId, checklistItemId: itemId, fileName: 'brake.jpg' },
    ]);
    expect(sent.inspection).toEqual({
      scheduleTitle: 'Brake service',
      checklistType: 'Brake Inspection',
      checklistVersion: 3,
      priority: 'HIGH',
      mechanicName: 'M. Santos',
      chiefMechanicName: 'C. Reyes',
      outsourcedProvider: null,
      garageId: null,
      inspectedAt: '2026-11-27T01:00:00.000Z',
      mechanicRemarks: 'Pads replaced',
    });
    expect(sent).not.toHaveProperty('fuel');
    expect(JSON.stringify(sent)).not.toMatch(/materialCost|900/);
  });

  it('returns an existing pending referral instead of creating a duplicate', async () => {
    const tx = {
      vmmsRepairReferral: {
        findFirst: jest.fn().mockResolvedValue({ id: referralId }),
        create: jest.fn(),
      },
      vehicle: { findFirst: jest.fn() },
    };

    await expect(
      service.createFromWorkOrder(
        tx as unknown as Prisma.TransactionClient,
        schedule,
        {},
      ),
    ).resolves.toEqual({ id: referralId, created: false });

    expect(tx.vehicle.findFirst).not.toHaveBeenCalled();
    expect(tx.vmmsRepairReferral.create).not.toHaveBeenCalled();
  });

  it('does not queue a referral without a failed inspection finding', async () => {
    const tx = {
      vmmsRepairReferral: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({
          id: vehicleId,
          plateNumber: 'TGD 908',
          odometer: 12000,
        }),
      },
    };

    await expect(
      service.createFromWorkOrder(
        tx as unknown as Prisma.TransactionClient,
        schedule,
        { inspectionItems: [{ id: 'item-1', status: 'pass' }] },
      ),
    ).rejects.toThrow(
      'Mark at least one inspection item as failed before referring the work order.',
    );

    expect(tx.vmmsRepairReferral.create).not.toHaveBeenCalled();
  });

  it('creates an idempotent fuel-anomaly referral without schedule or cost fields', async () => {
    const fillUpId = 'c60d7310-2b44-42c8-8ff1-01f4e3cc6356';
    const anomalyId = '9c6f18ab-4b9e-4e31-bdf9-4c826a44ae6d';
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      fuelAnomaly: {
        findUnique: jest.fn().mockResolvedValue({
          id: anomalyId,
          status: 'OPEN',
          efficiency: 4.5,
          rollingAverage: 9,
          note: 'Inspect the engine',
          fillUp: {
            id: fillUpId,
            odometer: 15400,
            entryDate: new Date('2026-11-20T00:00:00.000Z'),
            liters: 62.5,
            stationNameSnapshot: 'Shell Marikina',
            filledBy: 'J. Cruz',
            isVoided: false,
            vehicle: {
              id: vehicleId,
              plateNumber: 'TGD 908',
              odometer: 15000,
              isActive: true,
              deletedAt: null,
            },
          },
        }),
      },
      vmmsRepairReferral: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      workflowHistoryEvent: { create: jest.fn() },
    };
    prisma.$transaction.mockImplementation((callback) => callback(tx));

    const result = await service.createFromFuelAnomaly(anomalyId);

    expect(result).toEqual({ id: expect.any(String), created: true });
    const createCall = tx.vmmsRepairReferral.create.mock.calls[0][0];
    expect(createCall.data).toMatchObject({
      vehicleId,
      source: VmmsRepairReferralSource.FUEL_ANOMALY,
      fuelTransactionId: fillUpId,
      status: VmmsRepairReferralStatus.QUEUED,
    });
    expect(createCall.data).not.toHaveProperty('maintenanceScheduleId');
    expect(createCall.data).not.toHaveProperty('workOrderNumber');
    expect(createCall.data.requestPayload).toEqual({
      referralId: result.id,
      source: 'FUEL_ANOMALY',
      fuelTransactionId: fillUpId,
      vmmsVehicleId: vehicleId,
      vehiclePlate: 'TGD 908',
      odometerReading: 15400,
      findings: [
        {
          checklistItemId: anomalyId,
          label: 'Fuel efficiency anomaly',
          note: 'Recorded efficiency 4.5 km/L versus rolling average 9 km/L. Inspect the engine',
        },
      ],
      chiefMechanicRemarks: null,
      fuel: {
        entryDate: '2026-11-20',
        liters: 62.5,
        stationName: 'Shell Marikina',
        efficiencyKmPerL: 4.5,
        rollingAverageKmPerL: 9,
        thresholdPercent: null,
        filledBy: 'J. Cruz',
      },
    });
    expect(createCall.data.requestPayload).not.toHaveProperty('inspection');
    expect(createCall.data.requestPayload).not.toHaveProperty('photos');
  });

  it('returns the existing referral for a repeated fuel transaction', async () => {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      fuelAnomaly: {
        findUnique: jest.fn().mockResolvedValue({
          id: '9c6f18ab-4b9e-4e31-bdf9-4c826a44ae6d',
          status: 'RESOLVED',
          efficiency: 4.5,
          rollingAverage: 9,
          note: null,
          fillUp: {
            id: 'c60d7310-2b44-42c8-8ff1-01f4e3cc6356',
            odometer: 15400,
            isVoided: false,
            vehicle: {
              id: vehicleId,
              plateNumber: 'TGD 908',
              odometer: 15000,
              isActive: true,
              deletedAt: null,
            },
          },
        }),
      },
      vmmsRepairReferral: {
        findUnique: jest.fn().mockResolvedValue({ id: referralId }),
        create: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementation((callback) => callback(tx));

    await expect(
      service.createFromFuelAnomaly('9c6f18ab-4b9e-4e31-bdf9-4c826a44ae6d'),
    ).resolves.toEqual({ id: referralId, created: false });
    expect(tx.vmmsRepairReferral.create).not.toHaveBeenCalled();
  });

  it('sends the stable referral payload and marks a 202 response as sent', async () => {
    const now = new Date();
    prisma.vmmsRepairReferral.findUnique.mockResolvedValue({
      id: referralId,
      requestPayload: payload,
      status: VmmsRepairReferralStatus.QUEUED,
      attempts: 0,
      attemptWindowStartedAt: new Date(now.getTime() - 60_000),
      nextAttemptAt: new Date(now.getTime() - 1_000),
    });
    fetchMock.mockResolvedValue(new Response(null, { status: 202 }));

    await service.deliverOne(referralId);

    expect(fetchMock).toHaveBeenCalledWith(
      `${gatewayUrl}/vrms/integrations/vmms/repair-referrals`,
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer referral-service-token',
          'Content-Type': 'application/json',
          'Idempotency-Key': referralId,
        },
        body: JSON.stringify(payload),
      }),
    );
    expect(prisma.vmmsRepairReferral.updateMany).toHaveBeenLastCalledWith({
      where: { id: referralId, status: VmmsRepairReferralStatus.QUEUED },
      data: {
        status: VmmsRepairReferralStatus.SENT,
        deliveredAt: expect.any(Date),
        nextAttemptAt: null,
        lastErrorCode: null,
      },
    });
  });

  it.each([401, 403, 408, 429, 503])(
    'backs off after retryable HTTP %i response',
    async (status) => {
      const now = new Date('2026-11-27T00:00:00.000Z');
      jest.useFakeTimers();
      jest.setSystemTime(now);
      prisma.vmmsRepairReferral.findUnique.mockResolvedValue({
        id: referralId,
        requestPayload: payload,
        status: VmmsRepairReferralStatus.QUEUED,
        attempts: 0,
        attemptWindowStartedAt: new Date(now.getTime() - 60_000),
        nextAttemptAt: new Date(now.getTime() - 1_000),
      });
      fetchMock.mockResolvedValue(new Response(null, { status }));

      await service.deliverOne(referralId);

      expect(prisma.vmmsRepairReferral.updateMany).toHaveBeenLastCalledWith({
        where: { id: referralId, status: VmmsRepairReferralStatus.QUEUED },
        data: {
          nextAttemptAt: new Date(now.getTime() + 30_000),
          lastErrorCode: `http_${status}`,
        },
      });
    },
  );

  it('increases the backoff delay on successive attempts', async () => {
    const now = new Date('2026-11-27T00:00:00.000Z');
    jest.useFakeTimers();
    jest.setSystemTime(now);
    prisma.vmmsRepairReferral.findUnique.mockResolvedValue({
      id: referralId,
      requestPayload: payload,
      status: VmmsRepairReferralStatus.QUEUED,
      attempts: 1,
      attemptWindowStartedAt: new Date(now.getTime() - 60_000),
      nextAttemptAt: new Date(now.getTime() - 1_000),
    });
    fetchMock.mockResolvedValue(new Response(null, { status: 503 }));

    await service.deliverOne(referralId);

    expect(prisma.vmmsRepairReferral.updateMany).toHaveBeenLastCalledWith({
      where: { id: referralId, status: VmmsRepairReferralStatus.QUEUED },
      data: {
        nextAttemptAt: new Date(now.getTime() + 60_000),
        lastErrorCode: 'http_503',
      },
    });
  });

  it.each([
    ['network error', new Error('Connection reset'), 'network_error'],
    [
      'timeout',
      Object.assign(new Error('Request timed out'), { name: 'TimeoutError' }),
      'timeout',
    ],
  ] as const)(
    'backs off after a %s failure',
    async (_description, error, errorCode) => {
      const now = new Date('2026-11-27T00:00:00.000Z');
      jest.useFakeTimers();
      jest.setSystemTime(now);
      prisma.vmmsRepairReferral.findUnique.mockResolvedValue({
        id: referralId,
        requestPayload: payload,
        status: VmmsRepairReferralStatus.QUEUED,
        attempts: 0,
        attemptWindowStartedAt: new Date(now.getTime() - 60_000),
        nextAttemptAt: new Date(now.getTime() - 1_000),
      });
      fetchMock.mockRejectedValue(error);

      await service.deliverOne(referralId);

      expect(prisma.vmmsRepairReferral.updateMany).toHaveBeenLastCalledWith({
        where: { id: referralId, status: VmmsRepairReferralStatus.QUEUED },
        data: {
          nextAttemptAt: new Date(now.getTime() + 30_000),
          lastErrorCode: errorCode,
        },
      });
    },
  );

  it('marks a referral failed without retrying after a bad request', async () => {
    const now = new Date('2026-11-27T00:00:00.000Z');
    jest.useFakeTimers();
    jest.setSystemTime(now);
    prisma.vmmsRepairReferral.findUnique.mockResolvedValue({
      id: referralId,
      requestPayload: payload,
      status: VmmsRepairReferralStatus.QUEUED,
      attempts: 0,
      attemptWindowStartedAt: new Date(now.getTime() - 60_000),
      nextAttemptAt: new Date(now.getTime() - 1_000),
    });
    fetchMock.mockResolvedValue(new Response(null, { status: 400 }));

    await service.deliverOne(referralId);

    expect(prisma.vmmsRepairReferral.updateMany).toHaveBeenLastCalledWith({
      where: { id: referralId, status: VmmsRepairReferralStatus.QUEUED },
      data: {
        status: VmmsRepairReferralStatus.FAILED,
        failedAt: expect.any(Date),
        nextAttemptAt: null,
        lastErrorCode: 'http_400',
      },
    });
  });

  it('marks a referral failed when its retry window has expired', async () => {
    const now = new Date('2026-11-27T00:00:00.000Z');
    jest.useFakeTimers();
    jest.setSystemTime(now);
    prisma.vmmsRepairReferral.findUnique.mockResolvedValue({
      id: referralId,
      requestPayload: payload,
      status: VmmsRepairReferralStatus.QUEUED,
      attempts: 0,
      attemptWindowStartedAt: new Date(now.getTime() - 24 * 60 * 60 * 1000),
      nextAttemptAt: new Date(now.getTime() - 1_000),
    });

    await service.deliverOne(referralId);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(prisma.vmmsRepairReferral.updateMany).toHaveBeenLastCalledWith({
      where: { id: referralId, status: VmmsRepairReferralStatus.QUEUED },
      data: {
        status: VmmsRepairReferralStatus.FAILED,
        failedAt: expect.any(Date),
        nextAttemptAt: null,
        lastErrorCode: 'retry_window_expired',
      },
    });
  });

  it('manually retries a failed referral with its original idempotency key', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-11-27T00:00:00.000Z'));
    prisma.vmmsRepairReferral.findUnique
      .mockResolvedValueOnce({
        id: referralId,
        status: VmmsRepairReferralStatus.FAILED,
      })
      .mockResolvedValueOnce({
        id: referralId,
        requestPayload: payload,
        status: VmmsRepairReferralStatus.QUEUED,
        attempts: 0,
        attemptWindowStartedAt: new Date('2026-11-27T00:00:00.000Z'),
        nextAttemptAt: new Date('2026-11-27T00:00:00.000Z'),
      })
      .mockResolvedValueOnce({
        id: referralId,
        status: VmmsRepairReferralStatus.SENT,
      });
    fetchMock.mockResolvedValue(new Response(null, { status: 202 }));

    const result = await service.retryFailed(referralId);

    expect(result).toMatchObject({
      id: referralId,
      status: VmmsRepairReferralStatus.SENT,
    });
    expect(prisma.vmmsRepairReferral.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: referralId, status: VmmsRepairReferralStatus.FAILED },
      data: {
        status: VmmsRepairReferralStatus.QUEUED,
        attemptWindowStartedAt: new Date('2026-11-27T00:00:00.000Z'),
        nextAttemptAt: new Date('2026-11-27T00:00:00.000Z'),
        attempts: 0,
        failedAt: null,
        lastErrorCode: null,
        manualRetryCount: { increment: 1 },
      },
    });
    expect(fetchMock.mock.calls[0][1].headers['Idempotency-Key']).toBe(
      referralId,
    );
  });
});
