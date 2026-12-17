import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SystemType, UserRole } from '@prisma/client';
import type { Request } from 'express';
import type { AuthUser } from '../../../auth/account-check';
import { RoleSystem, Roles } from '../../../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../auth/guards/roles.guard';
import {
  CreateNumberCodingExceptionDto,
  NumberCodingExceptionListQueryDto,
  PublishNumberCodingExceptionDto,
  RevokeNumberCodingExceptionDto,
} from './number-coding-calendar.dto';
import {
  NumberCodingCalendarActor,
  NumberCodingCalendarService,
} from './number-coding-calendar.service';

type AdminRequest = Request & { user: AuthUser };

@Controller('settings/number-coding-calendar')
@UseGuards(JwtAuthGuard, RolesGuard)
@RoleSystem(SystemType.VMMS)
@Roles(UserRole.ADMIN)
export class NumberCodingCalendarController {
  constructor(private readonly calendar: NumberCodingCalendarService) {}

  @Get()
  list(
    @Query() query: NumberCodingExceptionListQueryDto,
    @Req() request: AdminRequest,
  ) {
    return this.calendar.list(query, this.actor(request));
  }

  @Post()
  create(
    @Body() body: CreateNumberCodingExceptionDto,
    @Req() request: AdminRequest,
  ) {
    return this.calendar.createDraft(body, this.actor(request));
  }

  @Patch(':id')
  updateDraft(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateNumberCodingExceptionDto,
    @Req() request: AdminRequest,
  ) {
    return this.calendar.updateDraft(id, body, this.actor(request));
  }

  @Post(':id/publish')
  publish(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PublishNumberCodingExceptionDto,
    @Req() request: AdminRequest,
  ) {
    return this.calendar.publish(id, body.reviewNote, this.actor(request));
  }

  @Post(':id/revoke')
  revoke(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RevokeNumberCodingExceptionDto,
    @Req() request: AdminRequest,
  ) {
    return this.calendar.revoke(id, body.reason, this.actor(request));
  }

  private actor(request: AdminRequest): NumberCodingCalendarActor {
    return {
      sub: request.user.sub,
      name: request.user.name,
      email: request.user.email,
      roles: request.user.roles,
    };
  }
}
