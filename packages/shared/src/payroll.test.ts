import { describe, expect, it } from 'vitest';
import { canApprove, computePayslip, daysEmployed, progressiveTax, type PayrollPolicy } from './payroll';

// Illustrative policy - NOT a statement of any country's tax law.
const policy: PayrollPolicy = {
  currency: 'USD',
  brackets: [
    { upTo: 100_00, rateBps: 0 },
    { upTo: 500_00, rateBps: 1500 },
    { upTo: null, rateBps: 3000 },
  ],
  socialEmployeeBps: 500,
  socialEmployerBps: 900,
  socialCeiling: 2_000_00,
  standardMonthlyHours: 173,
  overtimeMultiplierBps: 15_000,
};

describe('progressiveTax', () => {
  it('taxes each slice at its own rate', () => {
    expect(progressiveTax(50_00, policy.brackets)).toBe(0);
    expect(progressiveTax(500_00, policy.brackets)).toBe(60_00);
    expect(progressiveTax(1_000_00, policy.brackets)).toBe(60_00 + 150_00);
  });
});

describe('daysEmployed', () => {
  it('prorates joiners and leavers', () => {
    expect(daysEmployed('2026-02', '2025-01-01', null)).toBe(28);
    expect(daysEmployed('2026-03', '2026-03-16', null)).toBe(16);
    expect(daysEmployed('2026-03', '2020-01-01', '2026-03-10')).toBe(10);
    expect(daysEmployed('2026-03', '2026-04-01', null)).toBe(0);
  });
});

describe('computePayslip', () => {
  const catalog = [
    { code: 'TRANSPORT', name: 'Transport allowance', kind: 'EARNING' as const, calc: 'FIXED' as const, defaultValue: 50_00, taxable: false, pensionable: false },
    { code: 'HOUSING', name: 'Housing', kind: 'EARNING' as const, calc: 'PERCENT_OF_BASE' as const, defaultValue: 1000, taxable: true, pensionable: true },
    { code: 'LOAN', name: 'Staff loan', kind: 'DEDUCTION' as const, calc: 'FIXED' as const, defaultValue: 20_00, taxable: false, pensionable: false },
  ];

  it('computes a full month', () => {
    const r = computePayslip({
      period: '2026-03', baseSalary: 1_000_00, hireDate: '2020-01-01', exitDate: null,
      assigned: [{ code: 'TRANSPORT' }, { code: 'HOUSING' }, { code: 'LOAN' }],
      catalog, overtimeHours: 0, unpaidAbsenceDays: 0, policy,
    });
    expect(r.gross).toBe(1_000_00 + 50_00 + 100_00);
    expect(r.socialEmployee).toBe(55_00); // 5% of 1100
    expect(r.taxable).toBe(1_100_00 - 55_00);
    expect(r.incomeTax).toBe(60_00 + 163_50); // 15% of 400 + 30% of 545
    expect(r.net).toBe(r.gross - 55_00 - 223_50 - 20_00);
    expect(r.employerCost).toBe(r.gross + 99_00);
  });

  it('caps social security at the ceiling and pays overtime', () => {
    const r = computePayslip({
      period: '2026-03', baseSalary: 3_460_00, hireDate: '2020-01-01', exitDate: null,
      assigned: [], catalog, overtimeHours: 10, unpaidAbsenceDays: 0, policy,
    });
    expect(r.lines.find((l) => l.code === 'OVERTIME')?.amount).toBe(300_00); // 20/h * 1.5 * 10
    expect(r.socialEmployee).toBe(100_00);
  });
});

describe('canApprove', () => {
  it('enforces maker-checker', () => {
    expect(canApprove({ status: 'DRAFT', createdBy: 'A' }, 'A', ['APPROVER'])).toMatch(/Segregation/);
    expect(canApprove({ status: 'DRAFT', createdBy: 'A' }, 'B', ['PAYROLL'])).toMatch(/APPROVER/);
    expect(canApprove({ status: 'DRAFT', createdBy: 'A' }, 'B', ['APPROVER'])).toBeNull();
  });
});
