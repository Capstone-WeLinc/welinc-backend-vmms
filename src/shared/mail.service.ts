import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as nodemailer from 'nodemailer';

const SEND_TIMEOUT_MS = 5_000;

@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private transporter: nodemailer.Transporter | null = null;

  get isConfigured(): boolean {
    return this.transporter !== null;
  }

  onModuleInit(): void {
    if (this.transporter) void this.verifyTransport();
  }

  constructor() {
    const host = process.env.SMTP_HOST;
    const port = process.env.SMTP_PORT
      ? parseInt(process.env.SMTP_PORT, 10)
      : 587;
    const user = process.env.SMTP_USER;
    // Brevo calls this secret an SMTP key; Nodemailer still expects it as `pass`.
    const pass = process.env.SMTP_KEY ?? process.env.SMTP_PASS;

    if (host && user && pass) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
        connectionTimeout: SEND_TIMEOUT_MS,
        greetingTimeout: SEND_TIMEOUT_MS,
        socketTimeout: SEND_TIMEOUT_MS,
      });
      this.logger.log(`SMTP Mailer initialized on host ${host}:${port}`);
    } else {
      this.logger.warn(
        'SMTP environment variables (SMTP_HOST, SMTP_USER, SMTP_KEY) not fully set. Mailer will log to console in development mode.',
      );
    }
  }

  async sendMail(options: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<void> {
    const from =
      process.env.SMTP_FROM || 'WeLinc Logistics <no-reply@welinc.com>';

    if (this.transporter) {
      try {
        await this.transporter.sendMail({
          from,
          to: options.to,
          subject: options.subject,
          text: options.text,
          html: options.html,
        });
        this.logger.log(`Email successfully sent to ${options.to}`);
      } catch (error) {
        this.logger.error(`Failed to send email to ${options.to}`, error);
        this.logFallback(options);
        throw error;
      }
    } else {
      this.logFallback(options);
    }
  }

  async sendMailRequired(options: {
    to: string;
    subject: string;
    text: string;
    html?: string;
  }): Promise<void> {
    if (!this.transporter) {
      throw new Error('SMTP is not configured for notification delivery.');
    }
    await this.transporter.sendMail({
      from: process.env.SMTP_FROM || 'WeLinc Logistics <no-reply@welinc.com>',
      to: options.to,
      subject: options.subject,
      text: options.text,
      html: options.html,
    });
    this.logger.log(`Email successfully sent to ${options.to}`);
  }

  private async verifyTransport(): Promise<void> {
    try {
      await this.transporter?.verify();
      this.logger.log('SMTP transport verified and ready.');
    } catch (error: unknown) {
      const code =
        error &&
        typeof error === 'object' &&
        'code' in error &&
        typeof error.code === 'string'
          ? error.code
          : error instanceof Error
            ? error.name
            : 'smtp_verification_failed';
      this.logger.warn(`SMTP transport verification failed (${code}).`);
    }
  }

  private logFallback(options: { to: string; subject: string; text: string }) {
    const logMessage = `
==================================================
📬  [DEVELOPMENT MAIL FALLBACK]
Date:    ${new Date().toISOString()}
To:      ${options.to}
Subject: ${options.subject}
Content:
${options.text}
==================================================
`;
    console.log(logMessage);
  }
}
