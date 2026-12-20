type NotificationEmailContent = {
  eventCode: string | null;
  category: string;
  title: string;
  message: string;
  actionUrl?: string;
};

type Tone = 'info' | 'success' | 'warning' | 'danger';

const BRAND = {
  navy: '#1a1f6e',
  ink: '#0f172a',
  muted: '#64748b',
  border: '#e2e8f0',
  panel: '#f8fafc',
  gold: '#e8b800',
};

const TONES: Record<
  Tone,
  { background: string; color: string; border: string }
> = {
  info: { background: '#eef2ff', color: '#3730a3', border: '#c7d2fe' },
  success: { background: '#ecfdf5', color: '#047857', border: '#a7f3d0' },
  warning: { background: '#fffbeb', color: '#b45309', border: '#fde68a' },
  danger: { background: '#fef2f2', color: '#b91c1c', border: '#fecaca' },
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const escaped: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return escaped[character] ?? character;
  });
}

function toneFor(eventCode: string | null): Tone {
  if (!eventCode) return 'info';
  if (/(OVERDUE|ESCALATION|ANOMALY|REJECTED|CANCELLED)/.test(eventCode)) {
    return 'danger';
  }
  if (/(^|_)(DUE|DEFECT)(_|$)/.test(eventCode)) return 'warning';
  if (/(ASSIGNMENT|ACCEPTED|COMPLETED)/.test(eventCode)) return 'success';
  return 'info';
}

export function buildNotificationEmailHtml(
  notification: NotificationEmailContent,
): string {
  const title = escapeHtml(notification.title);
  const message = escapeHtml(notification.message);
  const category = escapeHtml(notification.category.replace(/_/g, ' '));
  const preheader = escapeHtml(
    `${notification.title}. ${notification.message}`,
  );
  const tone = TONES[toneFor(notification.eventCode)];
  const action = notification.actionUrl
    ? `<a href="${escapeHtml(notification.actionUrl)}" style="display:inline-block;padding:11px 18px;background:${BRAND.navy};border-radius:8px;color:#ffffff;font-size:14px;font-weight:bold;text-decoration:none;">Open related VMMMS record</a>`
    : 'Open VMMMS to review this notification.';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background:#f1f4fa;">
  <span style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${preheader}</span>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f4fa;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${BRAND.border};border-radius:12px;overflow:hidden;">
        <tr><td style="font-family:Arial,'Helvetica Neue',Helvetica,sans-serif;background:${BRAND.navy};padding:20px 28px;color:#ffffff;font-size:20px;font-weight:bold;letter-spacing:0.3px;">WeLinc VMMMS</td></tr>
        <tr><td style="background:${BRAND.gold};height:4px;line-height:4px;font-size:0;">&nbsp;</td></tr>
        <tr><td style="padding:28px;font-family:Arial,'Helvetica Neue',Helvetica,sans-serif;color:${BRAND.ink};">
          <span style="display:inline-block;padding:4px 12px;border:1px solid ${tone.border};background:${tone.background};color:${tone.color};border-radius:999px;font-size:11px;font-weight:bold;letter-spacing:0.6px;text-transform:uppercase;">${category}</span>
          <h1 style="margin:14px 0 18px;color:${BRAND.ink};font-size:22px;line-height:1.3;">${title}</h1>
          <p style="margin:0 0 20px;color:${BRAND.ink};font-size:15px;line-height:1.6;white-space:pre-line;">${message}</p>
          <p style="margin:0;padding:12px 16px;background:${BRAND.panel};border-left:3px solid ${BRAND.gold};color:${BRAND.ink};font-size:14px;line-height:1.6;">${action}</p>
        </td></tr>
        <tr><td style="font-family:Arial,'Helvetica Neue',Helvetica,sans-serif;padding:16px 28px;background:${BRAND.panel};border-top:1px solid ${BRAND.border};color:${BRAND.muted};font-size:12px;line-height:1.5;">This is an automated notification from VMMMS. Notification preferences are managed in your VMMMS Profile.</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
