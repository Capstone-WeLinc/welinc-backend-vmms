import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/prisma.service';
import { HELP_STEP_IDS, HELP_TIP_IDS } from './help-ids';

export type HelpProgressResponse = {
  welcomeDismissedAt: Date | null;
  stepsDone: string[];
  tipsSeen: string[];
};

export type HelpChange =
  { dismissWelcome: true } | { stepDone: string } | { tipSeen: string };

@Injectable()
export class HelpService {
  constructor(private readonly prisma: PrismaService) {}

  async getProgress(authUserId: string): Promise<HelpProgressResponse> {
    const progress = await this.prisma.helpProgress.findUnique({
      where: { authUserId },
    });
    return progress
      ? {
          welcomeDismissedAt: progress.welcomeDismissedAt,
          stepsDone: progress.stepsDone,
          tipsSeen: progress.tipsSeen,
        }
      : { welcomeDismissedAt: null, stepsDone: [], tipsSeen: [] };
  }

  async applyChange(
    authUserId: string,
    body: unknown,
  ): Promise<HelpProgressResponse> {
    const change = this.parseChange(body);
    const now = new Date();

    if ('dismissWelcome' in change) {
      await this.prisma.$executeRaw`
        INSERT INTO "help_progress" ("auth_user_id", "welcome_dismissed_at", "updated_at")
        VALUES (${authUserId}::uuid, ${now}::timestamptz, CURRENT_TIMESTAMP)
        ON CONFLICT ("auth_user_id") DO UPDATE SET
          "welcome_dismissed_at" = COALESCE("help_progress"."welcome_dismissed_at", EXCLUDED."welcome_dismissed_at"),
          "updated_at" = CURRENT_TIMESTAMP
      `;
    } else if ('stepDone' in change) {
      await this.prisma.$executeRaw`
        INSERT INTO "help_progress" ("auth_user_id", "steps_done", "updated_at")
        VALUES (${authUserId}::uuid, ARRAY[${change.stepDone}]::varchar(30)[], CURRENT_TIMESTAMP)
        ON CONFLICT ("auth_user_id") DO UPDATE SET
          "steps_done" = CASE
            WHEN ${change.stepDone} = ANY("help_progress"."steps_done") THEN "help_progress"."steps_done"
            ELSE array_append("help_progress"."steps_done", ${change.stepDone}::varchar(30))
          END,
          "updated_at" = CURRENT_TIMESTAMP
      `;
    } else {
      await this.prisma.$executeRaw`
        INSERT INTO "help_progress" ("auth_user_id", "tips_seen", "updated_at")
        VALUES (${authUserId}::uuid, ARRAY[${change.tipSeen}]::varchar(30)[], CURRENT_TIMESTAMP)
        ON CONFLICT ("auth_user_id") DO UPDATE SET
          "tips_seen" = CASE
            WHEN ${change.tipSeen} = ANY("help_progress"."tips_seen") THEN "help_progress"."tips_seen"
            ELSE array_append("help_progress"."tips_seen", ${change.tipSeen}::varchar(30))
          END,
          "updated_at" = CURRENT_TIMESTAMP
      `;
    }

    return this.getProgress(authUserId);
  }

  private parseChange(body: unknown): HelpChange {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException({
        code: 'ONE_HELP_CHANGE',
        message: 'Exactly one help change is required.',
      });
    }
    const value = body as Record<string, unknown>;
    const keys = Object.keys(value);
    if (keys.length !== 1) {
      throw new BadRequestException({
        code: 'ONE_HELP_CHANGE',
        message: 'Exactly one help change is required.',
      });
    }

    if (keys[0] === 'dismissWelcome' && value.dismissWelcome === true) {
      return { dismissWelcome: true };
    }
    if (keys[0] === 'stepDone' && typeof value.stepDone === 'string') {
      if (
        !HELP_STEP_IDS.includes(
          value.stepDone as (typeof HELP_STEP_IDS)[number],
        )
      ) {
        throw new BadRequestException({
          code: 'UNKNOWN_HELP_ID',
          message: 'Unknown help step id.',
        });
      }
      return { stepDone: value.stepDone };
    }
    if (keys[0] === 'tipSeen' && typeof value.tipSeen === 'string') {
      if (
        !HELP_TIP_IDS.includes(value.tipSeen as (typeof HELP_TIP_IDS)[number])
      ) {
        throw new BadRequestException({
          code: 'UNKNOWN_HELP_ID',
          message: 'Unknown help tip id.',
        });
      }
      return { tipSeen: value.tipSeen };
    }
    throw new BadRequestException({
      code: 'ONE_HELP_CHANGE',
      message: 'Exactly one valid help change is required.',
    });
  }
}
