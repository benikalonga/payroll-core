import { z } from 'zod';
import { applyBps, CURRENCY_CODES, roundHalfEven, type CurrencyCode } from './money';
import { codeSchema, idSchema, isoDateSchema } from './sync';

export const COMPONENT_KINDS = ['EARNING', 'DEDUCTION'] as const;
export const COMPONENT_CALCS = ['FIXED', 'PERCENT_OF_BASE'] as const;

export interface PayComponent {
  code: string;
  name: string;
  kind: (typeof COMPONENT_KINDS)[number];
  calc: (typeof COMPONENT_CALCS)[number];
  /** Minor units for FIXED, basis points for PERCENT_OF_BASE. */
  defaultValue: number;
  taxable: boolean;
  pensionable: boolean;
}

export interface TaxBracket {
  /** Upper bound of the bracket in minor units; null = no limit. */
  upTo: number | null;
  rateBps: number;
}

export interface PayrollPolicy {
  currency: CurrencyCode;
  brackets: TaxBracket[];
  socialEmployeeBps: number;
  socialEmployerBps: number;
  /** Monthly ceiling of pensionable pay subject to social security. */
  socialCeiling: number;
  standardMonthlyHours: number;
  overtimeMultiplierBps: number;
}

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM');
const minor = z.number().int().nonnegative();

export const employeeUpsertSchema = z.object({
  id: idSchema,
  employeeCode: codeSchema,
  /** Placeholder label only - real names live in the HRIS, never in this system. */
  displayName: z.string().regex(/^[A-Z0-9_ -]{1,64}$/, 'Use a placeholder label such as EMPLOYEE_0001'),
  departmentCode: codeSchema,
  baseSalary: minor,
  currency: z.enum(CURRENCY_CODES as [CurrencyCode, ...CurrencyCode[]]),
  hireDate: isoDateSchema,
  exitDate: isoDateSchema.nullable().default(null),
  components: z.array(z.object({ code: codeSchema, value: z.number().int().nonnegative().optional() })).default([]),
  /** Optimistic concurrency: version the edit was based on (0 for new). */
  baseVersion: z.number().int().nonnegative(),
});
export type EmployeeUpsert = z.infer<typeof employeeUpsertSchema>;

export const attendanceSchema = z.object({
  employeeId: idSchema,
  period,
  overtimeHours: z.number().min(0).max(200),
  unpaidAbsenceDays: z.number().min(0).max(31),
});

export const payrunCreateSchema = z.object({ id: idSchema, period, payDate: isoDateSchema });
export const payrunActionSchema = z.object({ id: idSchema });

/** Progressive tax: each bracket's rate applies only to the slice inside it. */
export function progressiveTax(taxable: number, brackets: TaxBracket[]): number {
  let tax = 0;
  let lower = 0;
  for (const b of brackets) {
    if (taxable <= lower) break;
    const upper = b.upTo ?? Number.POSITIVE_INFINITY;
    const slice = Math.min(taxable, upper) - lower;
    tax += (slice * b.rateBps) / 10_000;
    lower = upper;
  }
  return roundHalfEven(tax);
}

export function daysInMonth(p: string): number {
  const [y, m] = p.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Calendar days employed within the period (handles mid-month joiners and leavers). */
export function daysEmployed(p: string, hireDate: string, exitDate: string | null): number {
  const total = daysInMonth(p);
  const start = `${p}-01`;
  const end = `${p}-${String(total).padStart(2, '0')}`;
  const from = hireDate > start ? hireDate : start;
  const to = exitDate && exitDate < end ? exitDate : end;
  if (from > to) return 0;
  return Number(to.slice(8, 10)) - Number(from.slice(8, 10)) + 1;
}

export interface PayslipLine {
  code: string;
  name: string;
  kind: 'EARNING' | 'DEDUCTION' | 'STATUTORY' | 'EMPLOYER';
  amount: number;
}

export interface PayslipResult {
  lines: PayslipLine[];
  gross: number;
  taxable: number;
  socialEmployee: number;
  socialEmployer: number;
  incomeTax: number;
  totalDeductions: number;
  net: number;
  employerCost: number;
  warnings: string[];
}

export interface PayslipInput {
  period: string;
  baseSalary: number;
  hireDate: string;
  exitDate: string | null;
  assigned: Array<{ code: string; value?: number }>;
  catalog: PayComponent[];
  overtimeHours: number;
  unpaidAbsenceDays: number;
  policy: PayrollPolicy;
}

/**
 * Deterministic payslip computation, shared by the server (authoritative) and
 * the browser (offline preview). Order: prorated base → overtime → earnings →
 * social security (capped) → income tax on taxable pay → other deductions.
 */
export function computePayslip(i: PayslipInput): PayslipResult {
  const warnings: string[] = [];
  const dim = daysInMonth(i.period);
  const employedDays = daysEmployed(i.period, i.hireDate, i.exitDate);
  const paidDays = Math.max(0, employedDays - i.unpaidAbsenceDays);
  const base = roundHalfEven((i.baseSalary * paidDays) / dim);
  if (paidDays < dim) warnings.push(`Prorated base: ${paidDays}/${dim} days`);

  const lines: PayslipLine[] = [{ code: 'BASE', name: 'Base salary', kind: 'EARNING', amount: base }];
  let gross = base;
  let taxableEarnings = base;
  let pensionable = base;

  if (i.overtimeHours > 0) {
    const hourly = i.baseSalary / i.policy.standardMonthlyHours;
    const ot = roundHalfEven((hourly * i.overtimeHours * i.policy.overtimeMultiplierBps) / 10_000);
    lines.push({ code: 'OVERTIME', name: `Overtime ${i.overtimeHours}h`, kind: 'EARNING', amount: ot });
    gross += ot;
    taxableEarnings += ot;
    pensionable += ot;
  }

  const catalog = new Map(i.catalog.map((c) => [c.code, c]));
  const deductions: PayslipLine[] = [];
  for (const a of i.assigned) {
    const c = catalog.get(a.code);
    if (!c) {
      warnings.push(`Unknown component ${a.code} ignored`);
      continue;
    }
    const value = a.value ?? c.defaultValue;
    const amount = c.calc === 'FIXED' ? value : applyBps(base, value);
    if (c.kind === 'EARNING') {
      lines.push({ code: c.code, name: c.name, kind: 'EARNING', amount });
      gross += amount;
      if (c.taxable) taxableEarnings += amount;
      if (c.pensionable) pensionable += amount;
    } else {
      deductions.push({ code: c.code, name: c.name, kind: 'DEDUCTION', amount });
    }
  }

  const socialBase = Math.min(pensionable, i.policy.socialCeiling);
  const socialEmployee = applyBps(socialBase, i.policy.socialEmployeeBps);
  const socialEmployer = applyBps(socialBase, i.policy.socialEmployerBps);
  const taxable = Math.max(0, taxableEarnings - socialEmployee);
  const incomeTax = progressiveTax(taxable, i.policy.brackets);

  lines.push({ code: 'SOCIAL_EE', name: 'Social security (employee)', kind: 'STATUTORY', amount: socialEmployee });
  lines.push({ code: 'INCOME_TAX', name: 'Income tax', kind: 'STATUTORY', amount: incomeTax });
  lines.push(...deductions);
  lines.push({ code: 'SOCIAL_ER', name: 'Social security (employer)', kind: 'EMPLOYER', amount: socialEmployer });

  const totalDeductions = socialEmployee + incomeTax + deductions.reduce((a, d) => a + d.amount, 0);
  const net = gross - totalDeductions;
  if (net < 0) warnings.push('Deductions exceed gross pay');
  return { lines, gross, taxable, socialEmployee, socialEmployer, incomeTax, totalDeductions, net, employerCost: gross + socialEmployer, warnings };
}

/** Maker-checker: the approver must hold the role and must not be the preparer. */
export function canApprove(run: { status: string; createdBy: string }, actorId: string, roles: string[]): string | null {
  if (run.status !== 'DRAFT') return `Pay run is ${run.status}`;
  if (!roles.includes('APPROVER')) return 'Requires role APPROVER';
  if (run.createdBy === actorId) return 'Segregation of duties: preparer cannot approve';
  return null;
}
