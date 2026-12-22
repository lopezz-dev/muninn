import type { DataLocale } from '@muninn/core'
import type { AnyTool } from './define'

/**
 * El título de cada herramienta en inglés (ADR-0077, fase 5). El título es lo que ve el usuario: el conector en claude.ai y
 * el chip de la herramienta en el asistente. La descripción y los argumentos van al modelo y siguen en español. Una
 * herramienta sin traducción aquí sale con su título en español: un test avisa si falta alguna.
 */
export const TOOL_TITLES_EN: Record<string, string> = {
  overview: 'Daily overview',
  list_projects: 'List projects',
  project_status: 'Project status',
  list_tasks: 'Find tasks',
  get_task: 'Task details',
  list_columns: 'Project columns',
  recent_activity: 'Recent activity',
  create_project: 'Create project',
  create_task: 'Create task',
  create_tasks: 'Create tasks in bulk',
  update_task: 'Edit task',
  move_task: 'Move task',
  complete_task: 'Complete task',
  archive_task: 'Archive task',
  add_checklist_item: 'Add subtask',
  set_checklist_item_done: 'Tick off subtask',
  list_notes: 'Find notes',
  create_note: 'Create note',
  update_note: 'Edit note',
  move_note: 'Move note',
  list_note_comments: 'View note comments',
  comment_on_note: 'Comment on a note',
  reply_to_comment: 'Reply to a comment',
  resolve_comment: 'Resolve a comment',
  list_finance_accounts: 'Accounts and balances',
  list_finance_categories: 'Expense and income categories',
  list_transactions: 'Find transactions',
  finance_month_report: 'Monthly finance dashboard',
  get_finance_plan: 'Salary plan',
  suggest_refunds: 'Suggest which expense an income pays back',
  create_transaction: 'Record transaction',
  update_transaction: 'Edit transaction',
  archive_transaction: 'Archive transaction',
  create_finance_account: 'Create account',
  update_finance_account: 'Edit account',
  archive_finance_account: 'Archive account',
  create_finance_category: 'Create category',
  update_finance_category: 'Edit category',
  set_finance_plan: 'Save the salary plan',
  list_subscriptions: 'Subscriptions',
  create_subscription: 'Create subscription',
  record_subscription_charge: 'Record subscription charge',
  skip_subscription_charge: 'Skip subscription charge',
  archive_subscription: 'Archive subscription',
  list_news: 'News',
  news_digest: 'Daily news digest',
  fx_rate: 'Exchange rate',
  portfolio_summary: 'Portfolio summary',
  list_positions: 'Positions',
  list_trades: 'Trades',
  upsert_instrument: 'Add or update an instrument',
  record_trade: 'Record trade',
  archive_trade: 'Archive trade',
  set_prices: 'Set closing prices',
}

/** El título de una herramienta en el idioma de la cuenta. */
export const toolTitle = (tool: Pick<AnyTool, 'name' | 'title'>, locale: DataLocale = 'es') =>
  locale === 'en' ? (TOOL_TITLES_EN[tool.name] ?? tool.title) : tool.title
