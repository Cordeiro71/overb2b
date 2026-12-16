export type Step = {
  step_order: number;
  delay_days: number;
  subject_template: string;
  body_template: string;
  is_reply_in_thread: boolean;
  sent: number;
  unconfirmed: number;
};
export type Box = {
  id: string;
  email: string;
  status: string;
  sent_today: number;
  daily_limit: number;
  client_id: string | null;
  selected: boolean;
};
export type Campaign = {
  id: string;
  client_id: string;
  client_name: string;
  name: string;
  status: string;
  mx_routing_enabled: boolean;
  min_delay_minutes: number;
  max_delay_minutes: number;
  send_window_start: string;
  send_window_end: string;
  send_days: number[];
  daily_max_leads: number;
};
export type Detail = {
  campaign: Campaign;
  steps: Step[];
  mailboxes: Box[];
  totals: { status: string; total: number; warnings: number }[];
  canManage: boolean;
};
export const weekdays = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
