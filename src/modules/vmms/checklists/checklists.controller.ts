import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../../auth/guards/roles.guard';
import { ChecklistsService } from './checklists.service';
import { CreateChecklistDto, UpdateChecklistDto } from './dto';
import { SystemType, UserRole } from '@prisma/client';
import { Roles, RoleSystem } from '../../../auth/decorators/roles.decorator';

@Controller('checklists')
@UseGuards(JwtAuthGuard, RolesGuard)
@RoleSystem(SystemType.VMMS)
@Roles(UserRole.ADMIN, UserRole.OPERATIONS)
export class ChecklistsController {
  constructor(private readonly checklistsService: ChecklistsService) {}

  @Post()
  create(@Body() createChecklistDto: CreateChecklistDto) {
    return this.checklistsService.create(createChecklistDto);
  }

  @Get()
  @Roles(
    UserRole.ADMIN,
    UserRole.OPERATIONS,
    UserRole.CHIEF_MECHANIC,
    UserRole.MECHANIC,
  )
  findAll() {
    return this.checklistsService.findAll();
  }

  @Get('snapshot')
  @Roles(
    UserRole.ADMIN,
    UserRole.OPERATIONS,
    UserRole.CHIEF_MECHANIC,
    UserRole.MECHANIC,
  )
  findSnapshot() {
    return this.checklistsService.findSnapshot();
  }

  @Get(':id')
  @Roles(
    UserRole.ADMIN,
    UserRole.OPERATIONS,
    UserRole.CHIEF_MECHANIC,
    UserRole.MECHANIC,
  )
  findOne(@Param('id') id: string) {
    return this.checklistsService.findOne(id);
  }

  @Get('type/:type')
  @Roles(
    UserRole.ADMIN,
    UserRole.OPERATIONS,
    UserRole.CHIEF_MECHANIC,
    UserRole.MECHANIC,
  )
  findByType(@Param('type') type: string) {
    return this.checklistsService.findByType(type);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() updateChecklistDto: UpdateChecklistDto,
  ) {
    return this.checklistsService.update(id, updateChecklistDto);
  }

  @Patch('type/:type')
  updateByType(
    @Param('type') type: string,
    @Body() updateChecklistDto: UpdateChecklistDto,
  ) {
    return this.checklistsService.updateByType(type, updateChecklistDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.checklistsService.remove(id);
  }

  @Delete('type/:type')
  removeByType(@Param('type') type: string) {
    return this.checklistsService.removeByType(type);
  }

  @Post('sync')
  syncTemplates(
    @Body()
    templates: Record<string, { id: string; text: string }[]>,
  ) {
    return this.checklistsService.upsertMany(templates);
  }
}
