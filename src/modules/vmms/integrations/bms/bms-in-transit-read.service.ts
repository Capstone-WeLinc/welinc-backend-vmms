import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import type { Env } from '../../../../config/env';
import {
  BMS_IN_TRANSIT_TOKENS,
  ServiceTokenClient,
} from '../../../../auth/verify';

const POLL_INTERVAL_MS = 30_000;
const REQUEST_TIMEOUT_MS = 5_000;
const VEHICLE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PATH = '/bms/integrations/vmms/fleet/in-transit';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Injectable()
export class BmsInTransitReadService {
  private readonly logger = new Logger(BmsInTransitReadService.name);
  private readonly gatewayUrl: string;
  private vehicleIds = new Set<string>();
  private polledAt: number | null = null;
  private polling = false;
  private warnedUnavailable = false;

  constructor(
    config: ConfigService<Env, true>,
    @Inject(BMS_IN_TRANSIT_TOKENS)
    private readonly tokens: ServiceTokenClient,
  ) {
    this.gatewayUrl = config
      .get('SUITE_GATEWAY_INTERNAL_URL', { infer: true })
      .replace(/\/+$/, '');
  }

  onModuleInit(): void {
    void this.refresh();
  }

  @Interval(POLL_INTERVAL_MS)
  async poll(): Promise<void> {
    await this.refresh();
  }

  getVehicleIds(): string[] {
    if (
      this.polledAt === null ||
      Date.now() - this.polledAt >= POLL_INTERVAL_MS
    ) {
      return [];
    }
    return [...this.vehicleIds];
  }

  private async refresh(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    const startedAt = Date.now();
    try {
      const payload = await this.readFromBms();
      const ids = new Set<string>();
      for (const item of payload.items) {
        if (!isRecord(item) || typeof item.vmmsVehicleId !== 'string') {
          throw new Error('BMS returned an invalid in-transit item.');
        }
        const id = item.vmmsVehicleId.toLowerCase();
        if (!VEHICLE_ID_PATTERN.test(id)) {
          throw new Error('BMS returned an invalid VMMS vehicle ID.');
        }
        ids.add(id);
      }
      this.vehicleIds = ids;
      this.polledAt = startedAt;
      this.warnedUnavailable = false;
    } catch (error) {
      this.vehicleIds.clear();
      this.polledAt = null;
      if (!this.warnedUnavailable) {
        const detail = error instanceof Error ? error.message : 'unknown error';
        this.logger.warn(
          `BMS in-transit data is unavailable; showing no vehicles as In Transit (${detail}).`,
        );
        this.warnedUnavailable = true;
      }
    } finally {
      this.polling = false;
    }
  }

  private async readFromBms(): Promise<{ items: unknown[] }> {
    return this.tokens.withToken(async (token) => {
      const response = await fetch(`${this.gatewayUrl}${PATH}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`BMS answered with status ${response.status}.`);
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new Error('BMS returned invalid JSON.');
      }
      if (
        !isRecord(payload) ||
        !Array.isArray(payload.items) ||
        typeof payload.generatedAt !== 'string' ||
        !Number.isFinite(Date.parse(payload.generatedAt))
      ) {
        throw new Error('BMS returned an invalid in-transit response.');
      }
      return { items: payload.items };
    });
  }
}
