import { ConfigService } from '@nestjs/config';
import { BmsInTransitReadService } from './bms-in-transit-read.service';

const vehicleId = '8da72728-b06e-4475-945e-2cf3c99a996e';

describe('BmsInTransitReadService', () => {
  let service: BmsInTransitReadService;
  let tokens: { withToken: jest.Mock };
  let fetchMock: jest.SpyInstance;

  const response = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  beforeEach(() => {
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        response({ items: [], generatedAt: '2026-12-20T00:00:00.000Z' }),
      );
    tokens = {
      withToken: jest.fn((callback: (token: string) => Promise<unknown>) =>
        callback('bms-in-transit-token'),
      ),
    };
    service = new BmsInTransitReadService(
      {
        get: jest.fn().mockReturnValue('https://gateway.example.invalid/'),
      } as unknown as ConfigService<any, true>,
      tokens as any,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  it('reads the BMS route with a service token and returns VMMS vehicle IDs', async () => {
    fetchMock.mockResolvedValue(
      response({
        items: [
          {
            vmmsVehicleId: vehicleId,
            bookingNo: 'BK-1001',
            startedAt: '2026-12-20T00:00:00.000Z',
          },
        ],
        generatedAt: '2026-12-20T00:00:05.000Z',
      }),
    );

    await service.poll();

    expect(fetchMock).toHaveBeenCalledWith(
      'https://gateway.example.invalid/bms/integrations/vmms/fleet/in-transit',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer bms-in-transit-token',
        }),
      }),
    );
    expect(service.getVehicleIds()).toEqual([vehicleId]);
  });

  it('clears a previous successful result when BMS answers with an error', async () => {
    fetchMock.mockResolvedValueOnce(
      response({
        items: [{ vmmsVehicleId: vehicleId }],
        generatedAt: '2026-12-20T00:00:05.000Z',
      }),
    );
    await service.poll();
    expect(service.getVehicleIds()).toEqual([vehicleId]);

    fetchMock.mockResolvedValueOnce(response({ message: 'unavailable' }, 503));
    await service.poll();

    expect(service.getVehicleIds()).toEqual([]);
  });

  it('fails closed for malformed BMS responses', async () => {
    fetchMock.mockResolvedValue(
      response({
        items: [{ vmmsVehicleId: 'not-a-vehicle-id' }],
        generatedAt: '2026-12-20T00:00:05.000Z',
      }),
    );

    await service.poll();

    expect(service.getVehicleIds()).toEqual([]);
  });

  it('does not expose a successful poll after its 30-second freshness window', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-20T00:00:00.000Z'));
    fetchMock.mockResolvedValue(
      response({
        items: [{ vmmsVehicleId: vehicleId }],
        generatedAt: '2026-12-20T00:00:00.000Z',
      }),
    );
    await service.poll();

    jest.advanceTimersByTime(30_000);
    expect(service.getVehicleIds()).toEqual([]);
  });
});
