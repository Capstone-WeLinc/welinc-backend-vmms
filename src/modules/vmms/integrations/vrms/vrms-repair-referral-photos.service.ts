import { extname } from 'node:path';
import { Injectable, NotFoundException } from '@nestjs/common';
import { BlobStorageService } from '../../../../shared/blob-storage.service';
import { PrismaService } from '../../../../shared/prisma.service';
import {
  REFERRAL_PHOTO_TYPES,
  workOrderPhotoKey,
  type ReferralPhoto,
} from './vrms-referral-details';

/** Route 18: the bytes of a photo a referral listed, read from what the referral stored. */
@Injectable()
export class VrmsRepairReferralPhotosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: BlobStorageService,
  ) {}

  async get(referralId: string, photoId: string) {
    const referral = await this.prisma.vmmsRepairReferral.findUnique({
      where: { id: referralId },
      select: { maintenanceScheduleId: true, requestPayload: true },
    });
    const { photos } = (referral?.requestPayload ?? {}) as {
      photos?: ReferralPhoto[];
    };
    const photo = photos?.find(
      (candidate) => candidate.photoId === photoId.toLowerCase(),
    );
    if (!referral?.maintenanceScheduleId || !photo) {
      throw new NotFoundException('Referral photo not found.');
    }
    return {
      contentType: REFERRAL_PHOTO_TYPES[extname(photo.fileName).toLowerCase()],
      // A file that is gone answers 404 from the storage service.
      bytes: await this.storage.get(
        workOrderPhotoKey(
          referral.maintenanceScheduleId,
          photo.photoId,
          photo.fileName,
        ),
      ),
    };
  }
}
