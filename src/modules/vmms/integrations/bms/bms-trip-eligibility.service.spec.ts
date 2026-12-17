import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../../shared/prisma.service';
import {
  BmsTripEligibilityService,
  evaluateTripEligibility,
} from './bms-trip-eligibility.service';

describe('BMS trip eligibility', () => {
  const trip = {
    serviceDate: '2026-12-21', // Monday
    dispatchTime: '08:30',
    estimatedDrivingMinutes: 75,
    routeIncludesMakati: false,
  };

  it('blocks when any part of the drive overlaps the weekday window', () => {
    expect(evaluateTripEligibility('ABC 1231', trip)).toEqual({
      eligible: false,
      reasonCode: 'NUMBER_CODING',
      restrictedWindow: {
        start: '07:00',
        end: '10:00',
        timeZone: 'Asia/Manila',
      },
    });
  });

  it('allows travel for an ending not restricted that weekday', () => {
    expect(evaluateTripEligibility('ABC 1233', trip)).toMatchObject({
      eligible: true,
      reasonCode: null,
      restrictedWindow: null,
    });
  });

  it('uses Makati continuous hours and applies the complete trip interval', () => {
    expect(
      evaluateTripEligibility('ABC 1233', {
        ...trip,
        dispatchTime: '18:30',
        estimatedDrivingMinutes: 45,
        routeIncludesMakati: true,
      }),
    ).toMatchObject({
      eligible: false,
      restrictedWindow: {
        start: '07:00',
        end: '19:00',
        timeZone: 'Asia/Manila',
      },
    });
  });

  it('does not apply weekday coding on weekends', () => {
    expect(
      evaluateTripEligibility('ABC 1231', {
        ...trip,
        serviceDate: '2026-12-20', // Sunday
      }),
    ).toMatchObject({ eligible: true, reasonCode: null });
  });

  it('uses published national holidays and official Metro Manila suspensions', () => {
    expect(
      evaluateTripEligibility('ABC 1237', {
        ...trip,
        serviceDate: '2026-01-01', // national holiday
        routeIncludesMakati: true,
      }),
    ).toMatchObject({ eligible: true, reasonCode: null });
    expect(
      evaluateTripEligibility('ABC 1231', {
        ...trip,
        serviceDate: '2026-11-16', // NCR holiday, Proclamation 1449
      }),
    ).toMatchObject({ eligible: true, reasonCode: null });
    expect(
      evaluateTripEligibility('ABC 1235', {
        ...trip,
        serviceDate: '2027-03-25', // Maundy Thursday, Proclamation 1427
      }),
    ).toMatchObject({ eligible: true, reasonCode: null });
    expect(
      evaluateTripEligibility('ABC 1235', {
        ...trip,
        serviceDate: '2026-04-01', // Holy Wednesday, coding suspended from noon
        dispatchTime: '17:30',
      }),
    ).toMatchObject({ eligible: true, reasonCode: null });
  });

  it('keeps coding active before a partial-day suspension begins', () => {
    expect(
      evaluateTripEligibility('ABC 1235', {
        ...trip,
        serviceDate: '2026-04-01',
        dispatchTime: '08:00',
      }),
    ).toMatchObject({ eligible: false, reasonCode: 'NUMBER_CODING' });
  });

  it('applies published all-route calendar suspensions to a trip date', () => {
    expect(
      evaluateTripEligibility('ABC 1231', trip, [
        {
          serviceDate: '2026-12-21',
          scope: 'ALL_ROUTES',
          suspendFrom: null,
          suspendUntil: null,
        },
      ]),
    ).toMatchObject({ eligible: true, reasonCode: null });
  });

  it('limits Makati-only exceptions to trips marked as including Makati', () => {
    const exception = {
      serviceDate: '2026-12-21',
      scope: 'MAKATI_ONLY' as const,
      suspendFrom: null,
      suspendUntil: null,
    };
    expect(
      evaluateTripEligibility('ABC 1231', trip, [exception]),
    ).toMatchObject({
      eligible: false,
      reasonCode: 'NUMBER_CODING',
    });
    expect(
      evaluateTripEligibility(
        'ABC 1231',
        { ...trip, routeIncludesMakati: true },
        [exception],
      ),
    ).toMatchObject({ eligible: true, reasonCode: null });
  });

  it('applies a partial calendar suspension while preserving the remaining restricted window', () => {
    expect(
      evaluateTripEligibility(
        'ABC 1231',
        {
          ...trip,
          dispatchTime: '18:30',
          routeIncludesMakati: true,
        },
        [
          {
            serviceDate: '2026-12-21',
            scope: 'ALL_ROUTES',
            suspendFrom: '12:00',
            suspendUntil: '18:00',
          },
        ],
      ),
    ).toMatchObject({
      eligible: false,
      restrictedWindow: { start: '18:00', end: '19:00' },
    });
  });

  it('checks the next Manila day when the estimated drive crosses midnight', () => {
    expect(
      evaluateTripEligibility('ABC 1233', {
        ...trip,
        dispatchTime: '23:55',
        estimatedDrivingMinutes: 435,
      }),
    ).toMatchObject({
      eligible: false,
      restrictedWindow: {
        start: '07:00',
        end: '10:00',
        timeZone: 'Asia/Manila',
      },
    });
  });

  it('allows a trip that ends exactly when the restriction begins', () => {
    expect(
      evaluateTripEligibility('ABC 1231', {
        ...trip,
        dispatchTime: '05:45',
        estimatedDrivingMinutes: 75,
      }),
    ).toMatchObject({ eligible: true, reasonCode: null });
  });

  it('rejects invalid calendar dates instead of normalizing them', () => {
    expect(() =>
      evaluateTripEligibility('ABC 1231', {
        ...trip,
        serviceDate: '2026-02-31',
      }),
    ).toThrow(BadRequestException);
  });

  it('applies recurring holiday rules to future years without a year cutoff', () => {
    expect(
      evaluateTripEligibility('ABC 1233', {
        ...trip,
        serviceDate: '2030-01-01',
      }),
    ).toMatchObject({ eligible: true, reasonCode: null });
    expect(
      evaluateTripEligibility('ABC 1231', {
        ...trip,
        serviceDate: '2028-01-03',
      }),
    ).toMatchObject({ eligible: false, reasonCode: 'NUMBER_CODING' });
  });

  it('returns a non-success for an inactive vehicle', async () => {
    const prisma = {
      vehicle: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new BmsTripEligibilityService(
      prisma as unknown as PrismaService,
    );
    await expect(
      service.evaluate('00000000-0000-4000-8000-000000000000', trip),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('uses published calendar rows and returns the active policy revision', async () => {
    const prisma = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({
          id: '00000000-0000-4000-8000-000000000000',
          plateNumber: 'ABC 1231',
        }),
      },
      numberCodingException: {
        findMany: jest.fn().mockResolvedValue([
          {
            serviceDate: new Date('2026-12-21T00:00:00.000Z'),
            scope: 'ALL_ROUTES',
            suspendFrom: null,
            suspendUntil: null,
          },
        ]),
      },
      numberCodingCalendarState: {
        findUnique: jest.fn().mockResolvedValue({ revision: 7 }),
      },
    };
    const service = new BmsTripEligibilityService(
      prisma as unknown as PrismaService,
    );
    await expect(
      service.evaluate('00000000-0000-4000-8000-000000000000', trip),
    ).resolves.toMatchObject({
      eligible: true,
      reasonCode: null,
      policyVersion: 'number-coding-v3-r7',
    });
    expect(prisma.numberCodingException.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'PUBLISHED' }),
      }),
    );
  });
});
