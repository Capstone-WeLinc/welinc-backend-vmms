import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { MailService } from '../shared/mail.service';
import { PrismaService } from '../shared/prisma.service';

const requiredEvents = new Set([
  'MAINTENANCE_ASSIGNMENT',
  'MAINTENANCE_DUE',
  'MAINTENANCE_OVERDUE',
  'MAINTENANCE_ESCALATION',
  'FUEL_ANOMALY',
  'FUEL_ESCALATION',
  'VRMS_REFERRAL_ACCEPTED',
  'VRMS_FUEL_REFERRAL_ACCEPTED',
  'VRMS_REFERRAL_REJECTED',
  'VRMS_REPAIR_COMPLETED_REVIEW',
  'VRMS_REPAIR_CANCELLED_FOLLOWUP',
  'BMS_ODOMETER_REVIEW',
  'BMS_DEFECT_REVIEW',
]);

const optionalEvents = {
  MAINTENANCE_ODOMETER_REMINDER: {
    email: 'odometerReminderEmail',
    push: 'odometerReminderPush',
  },
  SCHEDULED_REPORT: {
    email: 'scheduledReportEmail',
    push: 'scheduledReportPush',
  },
  SYSTEM_ANNOUNCEMENT: {
    email: 'systemAnnouncementEmail',
    push: 'systemAnnouncementPush',
  },
} as const;

const MAX_ATTEMPTS = 8;
const maintenanceEvent = {
  CREATED: 'MAINTENANCE_ASSIGNMENT',
  DUE: 'MAINTENANCE_DUE',
  OVERDUE: 'MAINTENANCE_OVERDUE',
  ODOMETER_BUFFER: 'MAINTENANCE_ODOMETER_REMINDER',
} as const;
const maintenanceTitle = {
  CREATED: 'New maintenance assignment',
  DUE: 'Maintenance due',
  OVERDUE: 'Maintenance overdue',
  ODOMETER_BUFFER: 'Odometer reminder',
} as const;

@Injectable()
export class NotificationDeliveryService {
  private readonly logger = new Logger(NotificationDeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  @Cron('*/1 * * * *', { waitForCompletion: true })
  async processPending(): Promise<void> {
    try {
      await this.enqueueChannels();
      const pending = await this.prisma.notificationDelivery.findMany({
        where: { status: 'QUEUED', nextAttemptAt: { lte: new Date() } },
        include: { notification: true, maintenanceNotification: true },
        orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
        take: 100,
      });
      for (const item of pending) await this.deliver(item);
    } catch (error) {
      this.logger.error(
        'Notification channel delivery processing failed.',
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  private async enqueueChannels(): Promise<void> {
    const pending = await this.prisma.notification.findMany({
      where: { eventCode: { not: null }, channelsQueuedAt: null },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: { id: true, userId: true, eventCode: true },
    });

    for (const item of pending) {
      const eventCode = item.eventCode ?? '';
      const prefs = await this.prisma.vmmsNotificationPreference.findUnique({
        where: { userId: item.userId },
      });
      const channels: string[] = [];
      if (requiredEvents.has(eventCode)) {
        channels.push('EMAIL', 'PUSH');
      } else {
        const optionalKey =
          optionalEvents[eventCode as keyof typeof optionalEvents];
        if (optionalKey && prefs) {
          if (prefs[optionalKey.email] === true) channels.push('EMAIL');
          if (prefs[optionalKey.push] === true) channels.push('PUSH');
        }
      }

      await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.notification.updateMany({
          where: { id: item.id, channelsQueuedAt: null },
          data: { channelsQueuedAt: new Date() },
        });
        if (claimed.count !== 1 || !channels.length) return;
        await tx.notificationDelivery.createMany({
          data: channels.map((channel) => ({
            notificationId: item.id,
            channel,
          })),
          skipDuplicates: true,
        });
      });
    }

    const maintenanceItems = await this.prisma.maintenanceNotification.findMany(
      {
        where: { channelsQueuedAt: null },
        orderBy: { createdAt: 'asc' },
        take: 100,
        select: { id: true, userId: true, kind: true },
      },
    );
    for (const item of maintenanceItems) {
      const eventCode =
        maintenanceEvent[item.kind as keyof typeof maintenanceEvent];
      if (!eventCode) {
        await this.prisma.maintenanceNotification.updateMany({
          where: { id: item.id, channelsQueuedAt: null },
          data: { channelsQueuedAt: new Date() },
        });
        continue;
      }
      const prefs = await this.prisma.vmmsNotificationPreference.findUnique({
        where: { userId: item.userId },
      });
      const channels: string[] = [];
      if (requiredEvents.has(eventCode)) channels.push('EMAIL', 'PUSH');
      else if (eventCode === 'MAINTENANCE_ODOMETER_REMINDER' && prefs) {
        if (prefs.odometerReminderEmail) channels.push('EMAIL');
        if (prefs.odometerReminderPush) channels.push('PUSH');
      }
      await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.maintenanceNotification.updateMany({
          where: { id: item.id, channelsQueuedAt: null },
          data: { channelsQueuedAt: new Date() },
        });
        if (claimed.count !== 1 || !channels.length) return;
        await tx.notificationDelivery.createMany({
          data: channels.map((channel) => ({
            maintenanceNotificationId: item.id,
            channel,
          })),
          skipDuplicates: true,
        });
      });
    }
  }

  private async deliver(
    item: Prisma.NotificationDeliveryGetPayload<{
      include: { notification: true; maintenanceNotification: true };
    }>,
  ): Promise<void> {
    if (item.channel === 'EMAIL' && !this.mail.isConfigured) {
      await this.prisma.notificationDelivery.updateMany({
        where: { id: item.id, status: 'QUEUED' },
        data: { status: 'SKIPPED', lastError: 'smtp_not_configured' },
      });
      return;
    }
    try {
      if (item.channel === 'EMAIL') await this.sendEmail(item);
      else if (item.channel === 'PUSH') await this.sendPush(item);
      else throw new Error('Unsupported notification channel.');
      await this.prisma.notificationDelivery.updateMany({
        where: { id: item.id, status: 'QUEUED' },
        data: { status: 'DELIVERED', deliveredAt: new Date(), lastError: null },
      });
    } catch (error) {
      const attempts = item.attempts + 1;
      const terminal = attempts >= MAX_ATTEMPTS;
      const delaySeconds = Math.min(30 * 2 ** Math.min(attempts - 1, 10), 3600);
      await this.prisma.notificationDelivery.updateMany({
        where: { id: item.id, status: 'QUEUED' },
        data: {
          attempts,
          status: terminal ? 'FAILED' : 'QUEUED',
          nextAttemptAt: new Date(Date.now() + delaySeconds * 1000),
          lastError:
            error instanceof Error
              ? error.name.slice(0, 100)
              : 'delivery_error',
        },
      });
      if (terminal)
        this.logger.warn(
          `Notification ${item.notificationId} ${item.channel} delivery exhausted retries.`,
        );
    }
  }

  private async sendEmail(
    item: Prisma.NotificationDeliveryGetPayload<{
      include: { notification: true; maintenanceNotification: true };
    }>,
  ) {
    const notification = this.payload(item);
    const person = await this.prisma.vmmsPerson.findUnique({
      where: { authUserId: notification.userId },
      select: { email: true, isActive: true, deleted: true, erased: true },
    });
    if (
      !person ||
      !person.isActive ||
      person.deleted ||
      person.erased ||
      !person.email
    ) {
      throw new Error('Recipient email is unavailable.');
    }
    await this.mail.sendMailRequired({
      to: person.email,
      subject: `VMMS: ${notification.title}`,
      text: `${notification.title}\n\n${notification.message}\n\nOpen VMMS to review this notification.`,
    });
  }

  private async sendPush(
    item: Prisma.NotificationDeliveryGetPayload<{
      include: { notification: true; maintenanceNotification: true };
    }>,
  ) {
    const notification = this.payload(item);
    const devices = await this.prisma.vmmsPushDevice.findMany({
      where: { userId: notification.userId },
      select: { id: true, expoToken: true },
    });
    if (!devices.length) {
      await this.prisma.notificationDelivery.update({
        where: { id: item.id },
        data: { status: 'SKIPPED', lastError: 'no_registered_device' },
      });
      return;
    }
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(
        devices.map((device) => ({
          to: device.expoToken,
          title: notification.title,
          body: notification.message,
          data: {
            system: 'VMMS',
            notificationId: notification.id,
            eventCode: notification.eventCode,
            category: notification.category,
            actionType: notification.actionType,
            actionTargetId: notification.actionTargetId,
          },
          sound: 'default',
        })),
      ),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok)
      throw new Error(`Expo push returned HTTP ${response.status}.`);
    const payload = (await response.json()) as {
      data?: Array<{ status?: string; details?: { error?: string } }>;
    };
    const tickets = Array.isArray(payload.data) ? payload.data : [];
    if (tickets.length !== devices.length) {
      throw new Error('Expo returned an incomplete push delivery response.');
    }
    const invalidTokens = tickets
      .flatMap((ticket, index) =>
        ticket.status === 'error' &&
        ticket.details?.error === 'DeviceNotRegistered'
          ? [devices[index]?.id]
          : [],
      )
      .filter((id): id is string => Boolean(id));
    if (invalidTokens.length) {
      await this.prisma.vmmsPushDevice.deleteMany({
        where: { id: { in: invalidTokens } },
      });
    }
    if (tickets.length && invalidTokens.length === tickets.length) {
      await this.prisma.notificationDelivery.update({
        where: { id: item.id },
        data: { status: 'SKIPPED', lastError: 'all_devices_unregistered' },
      });
      return;
    }
    if (
      tickets.some(
        (ticket) =>
          ticket.status === 'error' &&
          ticket.details?.error !== 'DeviceNotRegistered',
      )
    ) {
      throw new Error('Expo rejected one or more push messages.');
    }
  }

  private payload(
    item: Prisma.NotificationDeliveryGetPayload<{
      include: { notification: true; maintenanceNotification: true };
    }>,
  ) {
    if (item.notification) {
      return {
        id: item.notification.id,
        userId: item.notification.userId,
        title: item.notification.title,
        message: item.notification.message,
        eventCode: item.notification.eventCode,
        category: item.notification.category,
        actionType: item.notification.actionType,
        actionTargetId: item.notification.actionTargetId,
      };
    }
    const maintenance = item.maintenanceNotification;
    if (!maintenance)
      throw new Error('Notification delivery has no source row.');
    const kind = maintenance.kind as keyof typeof maintenanceEvent;
    return {
      id: maintenance.id,
      userId: maintenance.userId,
      title: maintenanceTitle[kind] ?? 'Maintenance update',
      message: maintenance.message,
      eventCode: maintenanceEvent[kind] ?? null,
      category: 'MAINTENANCE',
      actionType: 'MAINTENANCE_SCHEDULE',
      actionTargetId: maintenance.scheduleId,
    };
  }
}
