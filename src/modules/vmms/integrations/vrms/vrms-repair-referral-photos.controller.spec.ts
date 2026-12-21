import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ResilientKeySet, TokenVerifier } from '../../../../auth/verify';
import { TOKEN_VERIFIER } from '../../../../auth/verify/guards';
import {
  fakeJwksFetch,
  signAccess,
  TEST_ISSUER,
  testSigner,
  type TestSigner,
} from '../../../../auth/verify/testing/test-auth';
import { BlobStorageService } from '../../../../shared/blob-storage.service';
import { PrismaService } from '../../../../shared/prisma.service';
import { VrmsRepairReferralPhotosController } from './vrms-repair-referral-photos.controller';
import { VrmsRepairReferralPhotosService } from './vrms-repair-referral-photos.service';

const referralId = 'c4b5a2e8-59c4-4c18-8bda-97e8df63f1c0';
const scheduleId = '23d53ff4-919c-4420-a7d3-83d077c2b93a';
const photoId = '9d0f4f0e-1c55-4c0b-9d4a-1a2b3c4d5e6f';
const otherId = 'ad0f4f0e-1c55-4c0b-9d4a-1a2b3c4d5e6f';

describe('Route 18: referral photo', () => {
  let app: INestApplication;
  let signer: TestSigner;
  const findUnique = jest.fn();
  const get = jest.fn();

  const token = (clientId = 'vrms') =>
    signAccess(signer, {
      sub: `client:${clientId}`,
      client_id: clientId,
      token_use: 'service',
      scope: 'repair.referral-photo.read',
    });
  const call = async (referral: string, photo: string, clientId?: string) =>
    request(app.getHttpServer())
      .get(`/integrations/vrms/repair-referrals/${referral}/photos/${photo}`)
      .set('Authorization', `Bearer ${await token(clientId)}`);

  beforeAll(async () => {
    signer = await testSigner();
    const jwks = fakeJwksFetch(() => signer.jwks);
    const module = await Test.createTestingModule({
      controllers: [VrmsRepairReferralPhotosController],
      providers: [
        VrmsRepairReferralPhotosService,
        {
          provide: PrismaService,
          useValue: { vmmsRepairReferral: { findUnique } },
        },
        { provide: BlobStorageService, useValue: { get } },
        {
          provide: TOKEN_VERIFIER,
          useValue: new TokenVerifier({
            issuer: TEST_ISSUER,
            audience: 'VMMS',
            keys: new ResilientKeySet({
              url: 'http://auth/jwks',
              fetch: jwks.fn,
            }),
          }),
        },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    findUnique.mockResolvedValue({
      maintenanceScheduleId: scheduleId,
      requestPayload: {
        photos: [{ photoId, checklistItemId: otherId, fileName: 'A.PNG' }],
      },
    });
    get.mockResolvedValue(Buffer.from('png-bytes'));
  });

  afterAll(() => app.close());

  it('answers the stored bytes of a listed photo', async () => {
    const response = await call(referralId, photoId);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual(Buffer.from('png-bytes'));
    expect(get).toHaveBeenCalledWith(
      `work-orders/${scheduleId}/${photoId}.png`,
    );
  });

  it('answers 404 for a photo the referral did not list', async () => {
    const response = await call(referralId, otherId);

    expect(response.status).toBe(404);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(get).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown referral or a bad id', async () => {
    findUnique.mockResolvedValue(null);

    expect((await call(referralId, photoId)).status).toBe(404);
    expect((await call('nope', photoId)).status).toBe(404);
    expect(get).not.toHaveBeenCalled();
  });

  it('answers 403 to another service', async () => {
    expect((await call(referralId, photoId, 'bms')).status).toBe(403);
    expect(findUnique).not.toHaveBeenCalled();
  });
});
