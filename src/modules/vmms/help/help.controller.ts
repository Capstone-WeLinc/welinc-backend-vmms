import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import { SystemType, UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../auth/guards/roles.guard';
import { RoleSystem, Roles } from '../../../auth/decorators/roles.decorator';
import { HelpService } from './help.service';

type HelpActor = { sub: string };

@Controller('help')
@UseGuards(JwtAuthGuard, RolesGuard)
@RoleSystem(SystemType.VMMS)
@Roles(UserRole.ADMIN, UserRole.OPERATIONS)
export class HelpController {
  constructor(private readonly help: HelpService) {}

  @Get()
  getProgress(@Req() req: { user: HelpActor }) {
    return this.help.getProgress(req.user.sub);
  }

  @Patch()
  applyChange(@Body() body: unknown, @Req() req: { user: HelpActor }) {
    return this.help.applyChange(req.user.sub, body);
  }
}
