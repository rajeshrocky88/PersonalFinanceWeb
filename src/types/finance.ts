import { z } from 'zod';

export const ACCOUNT_TYPES = [
  'checking',
  'savings',
  'credit_card',
  'cash',
  'investment',
  'loan',
] as const;

export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const BUDGET_GROUPS = ['fixed', 'flexible', 'non_monthly'] as const;
export type BudgetGroup = (typeof BUDGET_GROUPS)[number];

export const CATEGORY_TYPES = ['expense', 'income', 'transfer'] as const;
export type CategoryType = (typeof CATEGORY_TYPES)[number];

export const TRANSACTION_TYPES = ['debit', 'credit', 'transfer'] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export const FLOW_DIRECTIONS = ['debit', 'credit'] as const;
export type FlowDirection = (typeof FLOW_DIRECTIONS)[number];

export const RECURRING_FREQUENCIES = [
  'weekly',
  'biweekly',
  'monthly',
  'quarterly',
  'yearly',
] as const;
export type RecurringFrequency = (typeof RECURRING_FREQUENCIES)[number];

export const GOAL_TYPES = ['short_term', 'long_term'] as const;
export type GoalType = (typeof GOAL_TYPES)[number];

export const GOAL_COLORS = [
  '#2563EB',
  '#10B981',
  '#8B5CF6',
  '#F59E0B',
  '#EC4899',
  '#06B6D4',
  '#EF4444',
  '#14B8A6',
] as const;

export const AI_SUGGESTION_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type AiSuggestionStatus = (typeof AI_SUGGESTION_STATUSES)[number];

export const AI_SUGGESTION_SOURCES = ['rule', 'history', 'ai'] as const;
export type AiSuggestionSource = (typeof AI_SUGGESTION_SOURCES)[number];

export const aiSuggestionSchema = z.object({
  status: z.enum(AI_SUGGESTION_STATUSES).default('pending'),
  suggestedCategoryId: z.string(),
  previousCategoryId: z.string().nullable().default(null),
  suggestedMerchant: z.string().optional(),
  suggestedPattern: z.string().optional(),
  confidence: z.number().min(0).max(1),
  reason: z.string().default(''),
  source: z.enum(AI_SUGGESTION_SOURCES).default('ai'),
  model: z.string().optional(),
  applied: z.boolean().default(false),
  suggestedAt: z.string(),
});

export type AiSuggestion = z.infer<typeof aiSuggestionSchema>;

export const SUPPORTED_CURRENCIES = [
  { code: 'USD', symbol: '$', name: 'US Dollar' },
  { code: 'EUR', symbol: '€', name: 'Euro' },
  { code: 'GBP', symbol: '£', name: 'British Pound' },
  { code: 'INR', symbol: '₹', name: 'Indian Rupee' },
  { code: 'CAD', symbol: 'CA$', name: 'Canadian Dollar' },
  { code: 'AUD', symbol: 'A$', name: 'Australian Dollar' },
] as const;

export const financeMetadataSchema = z.object({
  schemaVersion: z.string().default('1.0.0'),
  lastUpdatedAt: z.string(),
  lastModifiedBy: z.enum(['web', 'mobile']).default('web'),
  currency: z.string().default('USD'),
});

export type FinanceMetadata = z.infer<typeof financeMetadataSchema>;

export const accountSchema = z.object({
  id: z.string(),
  name: z.string().min(1, 'Account name is required'),
  type: z.enum(ACCOUNT_TYPES),
  balance: z.number(),
  openingBalance: z.number().optional(),
  investedAmount: z.number().min(0).nullable().optional(),
  institution: z.string().default(''),
  createdAt: z.string(),
  updatedAt: z.string(),
  isDeleted: z.boolean().default(false),
});

export type Account = z.infer<typeof accountSchema>;

export const categorySchema = z.object({
  id: z.string(),
  name: z.string().min(1, 'Category name is required'),
  budgetGroup: z.enum(BUDGET_GROUPS).default('flexible'),
  type: z.enum(CATEGORY_TYPES).default('expense'),
  color: z.string().default('#64748B'),
  icon: z.string().default('tag'),
  createdAt: z.string(),
  updatedAt: z.string(),
  isDeleted: z.boolean().default(false),
});

export type Category = z.infer<typeof categorySchema>;

export const budgetSchema = z.object({
  id: z.string(),
  categoryId: z.string(),
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Month must be YYYY-MM'),
  limit: z.number().min(0),
  createdAt: z.string().optional().default(() => new Date().toISOString()),
  updatedAt: z.string(),
  isDeleted: z.boolean().default(false),
});

export type Budget = z.infer<typeof budgetSchema>;

export const transactionSchema = z.object({
  id: z.string(),
  externalId: z.string().nullable().default(null),
  accountId: z.string(),
  categoryId: z.string(),
  type: z.enum(TRANSACTION_TYPES),
  amount: z.number().nonnegative(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  merchant: z.string().min(1, 'Merchant is required'),
  originalStatement: z.string().default(''),
  notes: z.string().default(''),
  tags: z.array(z.string()).default([]),
  owner: z.string().default('Personal'),
  pending: z.boolean().default(false),
  reviewed: z.boolean().default(false),
  reviewedAt: z.string().nullable().default(null),
  reviewedBy: z.string().nullable().default(null),
  transferDirection: z.enum(FLOW_DIRECTIONS).nullable().optional(),
  transferGroupId: z.string().nullable().optional(),
  importBatchId: z.string().nullable().optional(),
  affectsBalance: z.boolean().optional(),
  aiSuggestion: aiSuggestionSchema.nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  isDeleted: z.boolean().default(false),
});

export type Transaction = z.infer<typeof transactionSchema>;

export const recurringRuleSchema = z.object({
  id: z.string(),
  merchant: z.string().min(1),
  amount: z.number().positive(),
  type: z.enum(TRANSACTION_TYPES),
  transferDirection: z.enum(FLOW_DIRECTIONS).nullable().optional(),
  accountId: z.string(),
  categoryId: z.string(),
  frequency: z.enum(RECURRING_FREQUENCIES),
  nextDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().default(''),
  isActive: z.boolean().default(true),
  createdAt: z.string(),
  updatedAt: z.string(),
  isDeleted: z.boolean().default(false),
});

export type RecurringRule = z.infer<typeof recurringRuleSchema>;

export const categoryRuleSchema = z.object({
  id: z.string(),
  pattern: z.string().min(1),
  matchField: z.enum(['merchant', 'originalStatement', 'both']).default('both'),
  cleanMerchant: z.string().optional(),
  categoryId: z.string(),
  isActive: z.boolean().default(true),
  createdAt: z.string(),
  updatedAt: z.string(),
  isDeleted: z.boolean().default(false),
});

export type CategoryRule = z.infer<typeof categoryRuleSchema>;

export const goalSchema = z.object({
  id: z.string(),
  name: z.string().min(1, 'Goal name is required'),
  type: z.enum(GOAL_TYPES).default('short_term'),
  targetAmount: z.number().positive('Target amount must be greater than 0'),
  accountIds: z.array(z.string()).default([]),
  targetDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Target date must be YYYY-MM-DD')
    .nullable()
    .optional()
    .default(null),
  monthlyContribution: z.number().min(0).nullable().optional().default(null),
  expectedAnnualReturn: z.number().min(0).max(50).optional().default(0),
  color: z.string().default('#2563EB'),
  icon: z.string().default('target'),
  notes: z.string().default(''),
  isCompleted: z.boolean().default(false),
  completedAt: z.string().nullable().optional().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
  isDeleted: z.boolean().default(false),
});

export type Goal = z.infer<typeof goalSchema>;

export const financeDatabaseSchema = z.object({
  metadata: financeMetadataSchema,
  accounts: z.array(accountSchema).default([]),
  categories: z.array(categorySchema).default([]),
  budgets: z.array(budgetSchema).default([]),
  transactions: z.array(transactionSchema).default([]),
  recurringRules: z.array(recurringRuleSchema).default([]),
  categoryRules: z.array(categoryRuleSchema).default([]),
  goals: z.array(goalSchema).default([]),
});

export type FinanceDatabase = z.infer<typeof financeDatabaseSchema>;

export function isLiabilityAccount(type: AccountType): boolean {
  return type === 'credit_card' || type === 'loan';
}

export function getTransactionFlowDirection(
  tx: Pick<Transaction, 'type' | 'transferDirection'>,
): FlowDirection {
  if (tx.type === 'credit') return 'credit';
  if (tx.type === 'debit') return 'debit';
  return tx.transferDirection === 'credit' ? 'credit' : 'debit';
}

export function getEffectiveTransactionType(
  tx: Pick<Transaction, 'type' | 'transferGroupId'>,
  category?: Pick<Category, 'type'> | null,
): TransactionType {
  if (tx.type === 'transfer' || tx.transferGroupId || category?.type === 'transfer') {
    return 'transfer';
  }
  return tx.type;
}

export function createUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function createEmptyDatabase(currency = 'USD'): FinanceDatabase {
  const now = new Date().toISOString();
  return {
    metadata: {
      schemaVersion: '1.0.0',
      lastUpdatedAt: now,
      lastModifiedBy: 'web',
      currency,
    },
    accounts: [],
    categories: [],
    budgets: [],
    transactions: [],
    recurringRules: [],
    categoryRules: [],
    goals: [],
  };
}

export const mobileTransactionItemSchema = z.object({
  id: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  type: z.enum(TRANSACTION_TYPES),
  amount: z.number().nonnegative(),
  merchant: z.string().min(1),
  accountId: z.string().optional(),
  accountName: z.string().optional(),
  categoryId: z.string().optional(),
  categoryName: z.string().optional(),
  toAccountId: z.string().optional(),
  toAccountName: z.string().optional(),
  transferDirection: z.enum(FLOW_DIRECTIONS).nullable().optional(),
  originalStatement: z.string().optional().default(''),
  notes: z.string().optional().default(''),
  tags: z.array(z.string()).optional(),
  owner: z.string().optional().default('Personal'),
  pending: z.boolean().optional().default(false),
  updateBalance: z.boolean().optional().default(true),
  externalId: z.string().nullable().optional().default(null),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

export type MobileTransactionItem = z.infer<typeof mobileTransactionItemSchema>;

export const mobileTransactionsInboxSchema = z.object({
  schemaVersion: z.string().default('1.0.0'),
  source: z.string().default('mobile'),
  updatedAt: z.string().optional(),
  transactions: z.array(mobileTransactionItemSchema).default([]),
});

export type MobileTransactionsInbox = z.infer<typeof mobileTransactionsInboxSchema>;

export interface MobileCatalog {
  schemaVersion: '1.0.0';
  updatedAt: string;
  currency: string;
  profileId?: string;
  profileName?: string;
  accounts: Array<{
    id: string;
    name: string;
    type: AccountType;
    institution: string;
  }>;
  categories: Array<{
    id: string;
    name: string;
    type: CategoryType;
    budgetGroup: BudgetGroup;
    color: string;
    icon: string;
  }>;
}

export const DEFAULT_PROFILE_ID = 'default';

export const PROFILE_COLORS = [
  '#2563EB',
  '#10B981',
  '#F59E0B',
  '#8B5CF6',
  '#EC4899',
  '#06B6D4',
  '#EF4444',
  '#6366F1',
] as const;

export type ProfileTemplate = 'standard' | 'india' | 'blank';

export const profileSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1, 'Profile name is required'),
  currency: z.string().default('USD'),
  color: z.string().default('#2563EB'),
  dataFileName: z.string().min(1),
  mobileCatalogFileName: z.string().min(1),
  mobileInboxFileName: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  isDeleted: z.boolean().default(false),
});

export type ProfileSummary = z.infer<typeof profileSummarySchema>;

export const profilesRegistrySchema = z.object({
  schemaVersion: z.string().default('1.0.0'),
  profiles: z.array(profileSummarySchema).default([]),
});

export type ProfilesRegistry = z.infer<typeof profilesRegistrySchema>;

export function createDefaultProfile(
  name = 'Primary',
  currency = 'USD',
  color = PROFILE_COLORS[0],
): ProfileSummary {
  const now = new Date().toISOString();
  return {
    id: DEFAULT_PROFILE_ID,
    name: name.trim() || 'Primary',
    currency: currency || 'USD',
    color,
    dataFileName: 'finance_data.json',
    mobileCatalogFileName: 'mobile_catalog.json',
    mobileInboxFileName: 'mobile_transactions.json',
    createdAt: now,
    updatedAt: now,
    isDeleted: false,
  };
}

export function createDefaultProfilesRegistry(
  name = 'Primary',
  currency = 'USD',
): ProfilesRegistry {
  return {
    schemaVersion: '1.0.0',
    profiles: [createDefaultProfile(name, currency)],
  };
}

export function createProfileSummary(input: {
  name: string;
  currency?: string;
  color?: string;
}): ProfileSummary {
  const now = new Date().toISOString();
  const id = createUuid();
  return {
    id,
    name: input.name.trim() || 'New Profile',
    currency: input.currency || 'USD',
    color: input.color || PROFILE_COLORS[1],
    dataFileName: `finance_data_${id}.json`,
    mobileCatalogFileName: `mobile_catalog_${id}.json`,
    mobileInboxFileName: `mobile_transactions_${id}.json`,
    createdAt: now,
    updatedAt: now,
    isDeleted: false,
  };
}
