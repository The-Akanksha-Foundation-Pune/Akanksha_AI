// Friendly names for the databases, for anything a person reads (user decision, 8 Dec 2026: people should see where
// an answer comes from, not the database's own name). Used by the switch note at the top of an answer, the Word
// export, the model's prompt (sql module) and, through GET /api/chat/databases, the chat box placeholder.
// Admin screens and the admin-only database picker keep the raw names. A database missing here shows its raw name.
export const DB_LABELS = {
  AFDW: 'Akanksha Foundation Data Warehouse',
  dr_workspace: 'Donor Relations Data',
  Budget: 'Budget and Spending Data',
  Finance: 'Finance Vouchers and Payments',
  pazy: 'Pazy Expenses and Invoices',
  Netsuite: 'Older Student Records (before 2023-24)',
  tether_forms: 'Tether Forms (IT visits)',
  IT_helpdesk: 'IT Helpdesk Tickets',
  IT_helpdesk_dev: 'IT Helpdesk (test)',
  akanksha_production: 'Alumni Tracking',
  alumni_connect: 'Alumni Connect',
  akanksha: 'Old Alumni Copy (not used)',
  consultant_mgmt: 'Consultant Management',
  consultant_mgmt_test: 'Consultant Management (test)',
  TimeTable: 'School Timetables',
  events_app: 'Events Calendar',
  fams_mysql_dev: 'Fixed Assets (test)',
};

export const dbLabel = (name) => DB_LABELS[name] || name || '';
