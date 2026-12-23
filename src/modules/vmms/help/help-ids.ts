export const HELP_STEP_IDS = [
  'dashboard',
  'vehicles',
  'scheduling',
  'requests-reviews',
  'work-orders',
  'checklists',
  'service-logs',
  'reports',
  'analytics',
  'maintenance-costing',
  'fuel-management',
  'settings',
] as const;

export const HELP_TIP_IDS = [
  ...HELP_STEP_IDS,
  'garages',
  'outsourced-providers',
  'audit-logs',
] as const;

export type HelpStepId = (typeof HELP_STEP_IDS)[number];
export type HelpTipId = (typeof HELP_TIP_IDS)[number];
