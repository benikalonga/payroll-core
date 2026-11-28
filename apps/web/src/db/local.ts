import type { Table } from 'dexie';
import type { CurrencyCode, PayComponent, PayrollPolicy, PayslipResult } from '@payroll/shared';
import { BASE_STORES, BaseDb, type Pending } from './base';

export interface Department { id: string; code: string; name: string; costCenter: string }
export interface Component extends PayComponent { id: string }
export interface Policy extends PayrollPolicy { id: string }
export interface Employee extends Pending {
  id: string;
  employeeCode: string;
  displayName: string;
  departmentCode: string;
  baseSalary: number;
  currency: CurrencyCode;
  hireDate: string;
  exitDate: string | null;
  components: Array<{ code: string; value?: number }>;
  version: number;
}
export interface Attendance extends Pending { id: string; employeeId: string; period: string; overtimeHours: number; unpaidAbsenceDays: number }
export interface PayRun extends Pending {
  id: string;
  period: string;
  payDate: string;
  status: 'DRAFT' | 'APPROVED' | 'PAID';
  employeeCount: number;
  totalGross: number;
  totalNet: number;
  totalEmployerCost: number;
  createdBy: string;
  approvedBy: string | null;
}
export interface Payslip extends PayslipResult { id: string; payRunId: string; employeeId: string; employeeCode: string; currency: CurrencyCode }

class PayrollDb extends BaseDb {
  declare departments: Table<Department, string>;
  declare components: Table<Component, string>;
  declare policies: Table<Policy, string>;
  declare employees: Table<Employee, string>;
  declare attendance: Table<Attendance, string>;
  declare payruns: Table<PayRun, string>;
  declare payslips: Table<Payslip, string>;

  constructor() {
    super('payroll-core');
    this.version(1).stores({
      ...BASE_STORES,
      departments: 'id',
      components: 'id',
      policies: 'id',
      employees: 'id, employeeCode, departmentCode',
      attendance: 'id, period, employeeId',
      payruns: 'id, period',
      payslips: 'id, payRunId, employeeId',
    });
  }
}

export const db = new PayrollDb();

export const ENTITY_TABLES: Record<string, string> = {
  department: 'departments',
  component: 'components',
  policy: 'policies',
  employee: 'employees',
  attendance: 'attendance',
  payrun: 'payruns',
  payslip: 'payslips',
};
