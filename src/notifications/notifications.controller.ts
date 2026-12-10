import {
  Controller,
  Body,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RoleSystem, Roles } from '../auth/decorators/roles.decorator';
import { SystemType, UserRole } from '@prisma/client';
import { NotificationsService } from './notifications.service';
import { NotificationsInboxQueryDto } from './notifications-inbox.dto';
import {
  RegisterPushDeviceDto,
  UnregisterPushDeviceDto,
  UpdateNotificationPreferencesDto,
} from './notification-settings.dto';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @UseGuards(JwtAuthGuard, RolesGuard)
  @RoleSystem(SystemType.VMMS)
  @Roles(
    UserRole.ADMIN,
    UserRole.OPERATIONS,
    UserRole.CHIEF_MECHANIC,
    UserRole.MECHANIC,
  )
  @Get('preferences')
  preferences(@Req() req: { user: { sub: string } }) {
    return this.notificationsService.getPreferences(req.user.sub);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @RoleSystem(SystemType.VMMS)
  @Roles(
    UserRole.ADMIN,
    UserRole.OPERATIONS,
    UserRole.CHIEF_MECHANIC,
    UserRole.MECHANIC,
  )
  @Patch('preferences')
  updatePreferences(
    @Req() req: { user: { sub: string } },
    @Body() body: UpdateNotificationPreferencesDto,
  ) {
    return this.notificationsService.updatePreferences(req.user.sub, body);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @RoleSystem(SystemType.VMMS)
  @Roles(
    UserRole.ADMIN,
    UserRole.OPERATIONS,
    UserRole.CHIEF_MECHANIC,
    UserRole.MECHANIC,
  )
  @Post('push-devices')
  registerPushDevice(
    @Req() req: { user: { sub: string } },
    @Body() body: RegisterPushDeviceDto,
  ) {
    return this.notificationsService.registerPushDevice(req.user.sub, body);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @RoleSystem(SystemType.VMMS)
  @Roles(
    UserRole.ADMIN,
    UserRole.OPERATIONS,
    UserRole.CHIEF_MECHANIC,
    UserRole.MECHANIC,
  )
  @Delete('push-devices')
  unregisterPushDevice(
    @Req() req: { user: { sub: string } },
    @Body() body: UnregisterPushDeviceDto,
  ) {
    return this.notificationsService.unregisterPushDevice(
      req.user.sub,
      body.expoToken,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('inbox')
  inbox(
    @Req() req: { user: { sub: string } },
    @Query() query: NotificationsInboxQueryDto,
  ) {
    return this.notificationsService.inbox(req.user.sub, query);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('inbox/read-all')
  markAllRead(@Req() req: { user: { sub: string } }) {
    return this.notificationsService.markAllRead(req.user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('inbox/:source/:id/read')
  markInboxItemRead(
    @Req() req: { user: { sub: string } },
    @Param('source') source: string,
    @Param('id') notificationId: string,
  ) {
    return this.notificationsService.markInboxItemRead(
      req.user.sub,
      source,
      notificationId,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Patch('inbox/:source/:id/unread')
  markInboxItemUnread(
    @Req() req: { user: { sub: string } },
    @Param('source') source: string,
    @Param('id') notificationId: string,
  ) {
    return this.notificationsService.markInboxItemUnread(
      req.user.sub,
      source,
      notificationId,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get()
  list(@Req() req: { user: { sub: string } }) {
    return this.notificationsService.listForUser(req.user.sub);
  }

  @UseGuards(JwtAuthGuard)
  @Patch(':id/read')
  markAsRead(
    @Req() req: { user: { sub: string } },
    @Param('id') notificationId: string,
  ) {
    return this.notificationsService.markAsRead(req.user.sub, notificationId);
  }
}
