import { randomUUID } from 'node:crypto';
import { emit } from '../sync/engine';
import { employeeChange } from '../domain/payroll';
import { pool, withTx } from './pool';

/**
 * Placeholder master data. The tax brackets and social rates are ILLUSTRATIVE
 * ONLY - configure the policy your jurisdiction actually requires.
 */
async function main(): Promise<void> {
  await withTx(async (conn) => {
    for (const [code, name, cc] of [['FIN', 'Finance', 'CC_100'], ['OPS', 'Operations', 'CC_200'], ['IT', 'Technology', 'CC_300']]) {
      await conn.query('INSERT IGNORE INTO departments (code, name, cost_center) VALUES (?, ?, ?)', [code, name, cc]);
      await emit(conn, [{ entity: 'department', id: code!, data: { id: code, code, name, costCenter: cc } }]);
    }
    const components = [
      ['TRANSPORT', 'Transport allowance', 'EARNING', 'FIXED', 5000, 0, 0],
      ['HOUSING', 'Housing allowance', 'EARNING', 'PERCENT_OF_BASE', 1000, 1, 1],
      ['MEAL', 'Meal allowance', 'EARNING', 'FIXED', 3000, 0, 0],
      ['STAFF_LOAN', 'Staff loan repayment', 'DEDUCTION', 'FIXED', 2000, 0, 0],
      ['UNION', 'Union dues', 'DEDUCTION', 'PERCENT_OF_BASE', 100, 0, 0],
    ] as const;
    for (const [code, name, kind, calc, value, taxable, pensionable] of components) {
      await conn.query('INSERT IGNORE INTO pay_components VALUES (?, ?, ?, ?, ?, ?, ?)', [code, name, kind, calc, value, taxable, pensionable]);
      await emit(conn, [{ entity: 'component', id: code, data: { id: code, code, name, kind, calc, defaultValue: value, taxable: !!taxable, pensionable: !!pensionable } }]);
    }
    const brackets = [{ upTo: 100_00, rateBps: 0 }, { upTo: 500_00, rateBps: 1500 }, { upTo: 2_000_00, rateBps: 2500 }, { upTo: null, rateBps: 3500 }];
    const policy = { currency: 'USD', brackets, socialEmployeeBps: 500, socialEmployerBps: 900, socialCeiling: 3_000_00, standardMonthlyHours: 173, overtimeMultiplierBps: 15000 };
    await conn.query('INSERT IGNORE INTO payroll_policies VALUES (?, ?, ?, ?, ?, ?, ?)', [
      'USD', JSON.stringify(brackets), policy.socialEmployeeBps, policy.socialEmployerBps, policy.socialCeiling, policy.standardMonthlyHours, policy.overtimeMultiplierBps,
    ]);
    await emit(conn, [{ entity: 'policy', id: 'USD', data: { id: 'USD', ...policy } }]);

    for (let n = 1; n <= 12; n++) {
      const code = `EMP-${String(n).padStart(4, '0')}`;
      const [exists] = await conn.query('SELECT id FROM employees WHERE employee_code = ?', [code]);
      if (exists) continue;
      const id = randomUUID();
      const dept = ['FIN', 'OPS', 'IT'][n % 3]!;
      const components = JSON.stringify([{ code: 'TRANSPORT' }, { code: 'HOUSING' }, ...(n % 4 === 0 ? [{ code: 'STAFF_LOAN' }] : [])]);
      await conn.query(
        `INSERT INTO employees (id, employee_code, display_name, department_code, base_salary, currency, hire_date, components, updated_by)
         VALUES (?, ?, ?, ?, ?, 'USD', ?, ?, 'SEED')`,
        [id, code, `EMPLOYEE_${String(n).padStart(4, '0')}`, dept, (600 + n * 85) * 100, `20${18 + (n % 7)}-0${1 + (n % 9)}-01`, components],
      );
      const [row] = await conn.query('SELECT * FROM employees WHERE id = ?', [id]);
      await emit(conn, [employeeChange(row)]);
    }
  });
  console.log('Seed complete.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
