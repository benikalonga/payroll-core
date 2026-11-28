import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { computePayslip, employeeUpsertSchema, formatMinor, fromMinor, toMinor } from '@payroll/shared';
import { Card, Field } from '../components/ui';
import { db, type Employee } from '../db/local';
import { syncManager } from '../sync/manager';

const today = () => new Date().toISOString().slice(0, 10);

export function EmployeeForm() {
  const { id = 'new' } = useParams();
  const nav = useNavigate();
  const existing = useLiveQuery(() => (id === 'new' ? undefined : db.employees.get(id)), [id]);
  const departments = useLiveQuery(() => db.departments.toArray(), [], []);
  const catalog = useLiveQuery(() => db.components.toArray(), [], []);
  const policy = useLiveQuery(() => db.policies.get('USD'), []);
  const [f, setF] = useState({ employeeCode: '', displayName: '', departmentCode: '', base: '', hireDate: today(), exitDate: '', components: [] as string[] });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (existing)
      setF({
        employeeCode: existing.employeeCode,
        displayName: existing.displayName,
        departmentCode: existing.departmentCode,
        base: fromMinor(existing.baseSalary, existing.currency),
        hireDate: existing.hireDate,
        exitDate: existing.exitDate ?? '',
        components: existing.components.map((c) => c.code),
      });
  }, [existing?.id, existing?.version]);

  let baseMinor = 0;
  try { baseMinor = f.base ? toMinor(f.base, 'USD') : 0; } catch { /* typing */ }
  const preview = policy
    ? computePayslip({
        period: today().slice(0, 7), baseSalary: baseMinor, hireDate: f.hireDate, exitDate: f.exitDate || null,
        assigned: f.components.map((code) => ({ code })), catalog, overtimeHours: 0, unpaidAbsenceDays: 0, policy,
      })
    : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = employeeUpsertSchema.safeParse({
      id: existing?.id ?? crypto.randomUUID(),
      employeeCode: f.employeeCode,
      displayName: f.displayName,
      departmentCode: f.departmentCode,
      baseSalary: baseMinor,
      currency: 'USD',
      hireDate: f.hireDate,
      exitDate: f.exitDate || null,
      components: f.components.map((code) => ({ code })),
      baseVersion: existing?.version ?? 0,
    });
    if (!parsed.success) return setError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const { baseVersion, ...rest } = parsed.data;
    const row: Employee = { ...rest, version: baseVersion, _pending: 1 };
    await db.transaction('rw', db.employees, db.outbox, async () => {
      await db.employees.put(row);
      await syncManager.enqueue('employee', 'upsert', parsed.data, existing ? undefined : { table: 'employees', id: row.id });
    });
    nav('/employees');
  };

  return (
    <>
      <Card title={existing ? `Edit ${existing.employeeCode} (v${existing.version})` : 'New employee'}>
        <form className="form" onSubmit={submit}>
          <div className="grid">
            <Field label="Employee code"><input value={f.employeeCode} onChange={(e) => setF({ ...f, employeeCode: e.target.value.toUpperCase() })} placeholder="EMP-0001" required /></Field>
            <Field label="Label" hint="Placeholder only, e.g. EMPLOYEE_0001"><input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value.toUpperCase() })} required /></Field>
            <Field label="Department">
              <select value={f.departmentCode} onChange={(e) => setF({ ...f, departmentCode: e.target.value })} required>
                <option value="">—</option>
                {departments.map((d) => <option key={d.id} value={d.code}>{d.name}</option>)}
              </select>
            </Field>
            <Field label="Monthly base (USD)"><input inputMode="decimal" value={f.base} onChange={(e) => setF({ ...f, base: e.target.value })} required /></Field>
            <Field label="Hire date"><input type="date" value={f.hireDate} onChange={(e) => setF({ ...f, hireDate: e.target.value })} required /></Field>
            <Field label="Exit date"><input type="date" value={f.exitDate} onChange={(e) => setF({ ...f, exitDate: e.target.value })} /></Field>
          </div>
          <Field label="Pay components">
            <div className="row">
              {catalog.map((c) => (
                <label key={c.code} className="tag" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    style={{ width: 'auto', minHeight: 0 }}
                    checked={f.components.includes(c.code)}
                    onChange={(e) => setF({ ...f, components: e.target.checked ? [...f.components, c.code] : f.components.filter((x) => x !== c.code) })}
                  />{' '}
                  {c.name}
                </label>
              ))}
            </div>
          </Field>
          {error && <p className="error">{error}</p>}
          <button className="primary">Save</button>
          <p className="muted">If someone else changed this employee while you were offline, the server reports a conflict on the Sync screen instead of overwriting their edit.</p>
        </form>
      </Card>
      {preview && (
        <Card title="Monthly payslip preview (offline)">
          <table>
            <tbody>
              {preview.lines.map((l) => (
                <tr key={l.code}><td>{l.name}</td><td>{l.kind}</td><td className="num">{formatMinor(l.amount, 'USD')}</td></tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={2}>Net pay</td><td className="num">{formatMinor(preview.net, 'USD')}</td></tr></tfoot>
          </table>
        </Card>
      )}
    </>
  );
}
