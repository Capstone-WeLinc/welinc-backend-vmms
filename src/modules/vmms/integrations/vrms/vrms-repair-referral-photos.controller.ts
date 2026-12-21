import {
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { ServiceRoute } from '../../../../auth/verify/guards';
import { VrmsRepairReferralPhotosService } from './vrms-repair-referral-photos.service';

// A bad id is a photo this referral never listed: VRMS skips a 404 and stops on a 400.
const id = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

@Controller('integrations/vrms/repair-referrals')
@ServiceRoute('repair.referral-photo.read', 'vrms')
export class VrmsRepairReferralPhotosController {
  constructor(private readonly photos: VrmsRepairReferralPhotosService) {}

  @Get(':referralId/photos/:photoId')
  async get(
    @Param('referralId', id) referralId: string,
    @Param('photoId', id) photoId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    const photo = await this.photos.get(referralId, photoId);
    return new StreamableFile(photo.bytes, { type: photo.contentType });
  }
}
