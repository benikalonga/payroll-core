import { randomUUID } from 'node:crypto';
import {
  attendanceSchema,
  canApprove,
  computePayslip,
  employeeUpsertSchema,
  payrunActionSchema,
  payrunCreateSchema,
  type PayComponent,
  type PayrollPolicy,
} from '@payroll/shared';
import { parseJson, type Conn } from '../db/pool';
import { ConflictError, DomainError, NotFoundError, invariant } from '../errors';
import type { RequestContext } from '../http/context';
import type { Change, CommandRegistry } from '../sync/engine';

function requireRole(ctx: RequestContext, role: string): void {
  if (!ctx.roles.includes(role)) throw new DomainError(`Requires role ${role}`, 'FORBIDDEN');
}

export function employeeChange(r: Record<string, any>): Change {
  return {
    entity: 'employee',
    id: r.id,
    data: {
      id: r.id,
      employeeCode: r.employee_code,
      displayName: r.display_name,
      departmentCode: r.department_code,
      baseSalary: r.base_salary,
      currency: r.currency,
      hireDate: r.hire_date,
      exitDate: r.exit_date,
      components: parseJson(r.components),
      version: r.version,
    },
  };
}

async function runChange(conn: Conn, id: string): Promise<Change> {
  const [r] = await conn.query('SELECT * FROM pay_runs WHERE id = ?', [id]);
  return {
    entity: 'payrun',
    id,
    data: {
      id,
      period: r.period,
      payDate: r.pay_date,
      status: r.status,
      employeeCount: r.employee_count,
      totalGross: r.total_gross,
      totalNet: r.total_net,
      totalEmployerCost: r.total_employer_cost,
      createdBy: r.created_by,
      approvedBy: r.approved_by,
      computedAt: r.computed_at,
    },
  };
}

async function loadPolicy(conn: Conn, currency: string): Promise<PayrollPolicy> {
  const [p] = await conn.query('SELECT * FROM payroll_policies WHERE currency = ?', [currency]);
  if (!p) throw new DomainError(`No payroll policy configured for ${currency}`);
  return {
    currency: p.currency,
    brackets: parseJson(p.brackets),
    socialEmployeeBps: p.social_employee_bps,
    socialEmployerBps: p.social_employer_bps,
    socialCeiling: p.social_ceiling,
    standardMonthlyHours: p.standard_monthly_hours,
    overtimeMultiplierBps: p.overtime_multiplier_bps,
  };
}

async function assertPeriodEditable(conn: Conn, period: string): Promise<void> {
  const [run] = await conn.query('SELECT status FROM pay_runs WHERE period = ?', [period]);
  if (run && run.status !== 'DRAFT') throw new DomainError(`Pay run for ${period} is ${run.status}; changes are locked`, 'LOCKED');
}

const employeeUpsert = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  requireRole(ctx, 'HR');
  const e = employeeUpsertSchema.parse(data);
  const [current] = await conn.query('SELECT * FROM employees WHERE id = ? FOR UPDATE', [e.id]);
  const currentVersion = current?.version ?? 0;
  if (currentVersion !== e.baseVersion) {
    // Another HR officer edited this record while we were offline.
    throw new ConflictError(`Employee changed on the server (v${currentVersion}, you edited v${e.baseVersion})`, employeeChange(current).data);
  }
  const [dept] = await conn.query('SELECT code FROM departments WHERE code = ?', [e.departmentCode]);
  invariant(dept, `Unknown department ${e.departmentCode}`);
  invariant(!e.exitDate || e.exitDate >= e.hireDate, 'Exit date precedes hire date');
  const codes = e.components.map((c) => c.code);
  if (codes.length) {
    const found: Array<{ code: string }> = await conn.query('SELECT code FROM pay_components WHERE code IN (?)', [codes]);
    const missing = codes.filter((c) => !found.some((f) => f.code === c));
    invariant(!missing.length, `Unknown pay components: ${missing.join(', ')}`);
  }
  const values = [e.employeeCode, e.displayName, e.departmentCode, e.baseSalary, e.currency, e.hireDate, e.exitDate, JSON.stringify(e.components), ctx.actorId];
  if (current) {
    await conn.query(
      `UPDATE employees SET employee_code=?, display_name=?, department_code=?, base_salary=?, currency=?, hire_date=?, exit_date=?, components=?, updated_by=?, version = version + 1 WHERE id = ?`,
      [...values, e.id],
    );
  } else {
    const [dup] = await conn.query('SELECT id FROM employees WHERE employee_code = ?', [e.employeeCode]);
    if (dup) throw new ConflictError(`Employee code ${e.employeeCode} already in use`);
    await conn.query(
      `INSERT INTO employees (employee_code, display_name, department_code, base_salary, currency, hire_date, exit_date, components, updated_by, id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [...values, e.id],
    );
  }
  const [row] = await conn.query('SELECT * FROM employees WHERE id = ?', [e.id]);
  return [employeeChange(row)];
};

const attendanceRecord = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  requireRole(ctx, 'HR');
  const a = attendanceSchema.parse(data);
  await assertPeriodEditable(conn, a.period);
  const [emp] = await conn.query('SELECT id FROM employees WHERE id = ?', [a.employeeId]);
  if (!emp) throw new NotFoundError('Employee');
  await conn.query(
    `INSERT INTO attendance (employee_id, period, overtime_hours, unpaid_absence_days, recorded_by) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE overtime_hours = VALUES(overtime_hours), unpaid_absence_days = VALUES(unpaid_absence_days), recorded_by = VALUES(recorded_by)`,
    [a.employeeId, a.period, a.overtimeHours, a.unpaidAbsenceDays, ctx.actorId],
  );
  const id = `${a.employeeId}:${a.period}`;
  return [{ entity: 'attendance', id, data: { id, ...a } }];
};

/** (Re)compute every payslip of a DRAFT run from current master data. */
async function computeRun(conn: Conn, runId: string, period: string): Promise<Change[]> {
  const catalog: PayComponent[] = (await conn.query('SELECT * FROM pay_components')).map((c: any) => ({
    code: c.code, name: c.name, kind: c.kind, calc: c.calc, defaultValue: c.default_value, taxable: !!c.taxable, pensionable: !!c.pensionable,
  }));
  const employees = await conn.query(
    `SELECT e.*, a.overtime_hours, a.unpaid_absence_days FROM employees e
     LEFT JOIN attendance a ON a.employee_id = e.id AND a.period = ?
     WHERE e.hire_date <= LAST_DAY(CONCAT(?, '-01')) AND (e.exit_date IS NULL OR e.exit_date >= CONCAT(?, '-01'))`,
    [period, period, period],
  );
  await conn.query('DELETE FROM payslips WHERE pay_run_id = ?', [runId]);
  const policies = new Map<string, PayrollPolicy>();
  const changes: Change[] = [];
  let gross = 0, net = 0, cost = 0;
  for (const e of employees) {
    if (!policies.has(e.currency)) policies.set(e.currency, await loadPolicy(conn, e.currency));
    const slip = computePayslip({
      period,
      baseSalary: e.base_salary,
      hireDate: e.hire_date,
      exitDate: e.exit_date,
      assigned: parseJson(e.components),
      catalog,
      overtimeHours: Number(e.overtime_hours ?? 0),
      unpaidAbsenceDays: Number(e.unpaid_absence_days ?? 0),
      policy: policies.get(e.currency)!,
    });
    const id = randomUUID();
    await conn.query(
      `INSERT INTO payslips (id, pay_run_id, employee_id, currency, gross, taxable, income_tax, social_employee, social_employer, net, line_items, warnings)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, runId, e.id, e.currency, slip.gross, slip.taxable, slip.incomeTax, slip.socialEmployee, slip.socialEmployer, slip.net, JSON.stringify(slip.lines), JSON.stringify(slip.warnings)],
    );
    gross += slip.gross;
    net += slip.net;
    cost += slip.employerCost;
    changes.push({
      entity: 'payslip',
      id: `${runId}:${e.id}`,
      data: { id: `${runId}:${e.id}`, payRunId: runId, employeeId: e.id, employeeCode: e.employee_code, currency: e.currency, ...slip },
    });
  }
  await conn.query(
    'UPDATE pay_runs SET employee_count = ?, total_gross = ?, total_net = ?, total_employer_cost = ?, computed_at = NOW(3) WHERE id = ?',
    [employees.length, gross, net, cost, runId],
  );
  return [await runChange(conn, runId), ...changes];
}

const payrunCreate = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  requireRole(ctx, 'PAYROLL');
  const r = payrunCreateSchema.parse(data);
  const [existing] = await conn.query('SELECT id FROM pay_runs WHERE period = ?', [r.period]);
  if (existing) throw new ConflictError(`A pay run already exists for ${r.period}`, { id: existing.id });
  await conn.query('INSERT INTO pay_runs (id, period, pay_date, created_by) VALUES (?, ?, ?, ?)', [r.id, r.period, r.payDate, ctx.actorId]);
  return computeRun(conn, r.id, r.period);
};

async function lockRun(conn: Conn, id: string) {
  const [run] = await conn.query('SELECT * FROM pay_runs WHERE id = ? FOR UPDATE', [id]);
  if (!run) throw new NotFoundError('Pay run');
  return run;
}

const payrunRecompute = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  requireRole(ctx, 'PAYROLL');
  const run = await lockRun(conn, payrunActionSchema.parse(data).id);
  invariant(run.status === 'DRAFT', `Pay run is ${run.status}`);
  return computeRun(conn, run.id, run.period);
};

const payrunApprove = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  const run = await lockRun(conn, payrunActionSchema.parse(data).id);
  const reason = canApprove({ status: run.status, createdBy: run.created_by }, ctx.actorId, ctx.roles);
  if (reason) throw new DomainError(reason, 'APPROVAL');
  await conn.query("UPDATE pay_runs SET status = 'APPROVED', approved_by = ?, approved_at = NOW(3) WHERE id = ?", [ctx.actorId, run.id]);
  return [await runChange(conn, run.id)];
};

const payrunMarkPaid = async (conn: Conn, data: unknown, ctx: RequestContext): Promise<Change[]> => {
  requireRole(ctx, 'PAYROLL');
  const run = await lockRun(conn, payrunActionSchema.parse(data).id);
  invariant(run.status === 'APPROVED', 'Only approved pay runs can be marked paid');
  await conn.query("UPDATE pay_runs SET status = 'PAID', paid_at = NOW(3) WHERE id = ?", [run.id]);
  return [await runChange(conn, run.id)];
};

export const payrollCommands: CommandRegistry = {
  'employee.upsert': employeeUpsert,
  'attendance.record': attendanceRecord,
  'payrun.create': payrunCreate,
  'payrun.recompute': payrunRecompute,
  'payrun.approve': payrunApprove,
  'payrun.markPaid': payrunMarkPaid,
};
