import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Card } from '../components/ui';
import { db } from '../db/local';
import { syncManager } from '../sync/manager';

export function Attendance() {
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const employees = useLiveQuery(() => db.employees.orderBy('employeeCode').toArray(), [], []);
  const records = useLiveQuery(() => db.attendance.where('period').equals(period).toArray(), [period], []);
  const locked = useLiveQuery(async () => {
    const run = await db.payruns.where('period').equals(period).first();
    return run && run.status !== 'DRAFT';
  }, [period]);

  const save = async (employeeId: string, field: 'overtimeHours' | 'unpaidAbsenceDays', value: number) => {
    const id = `${employeeId}:${period}`;
    const current = records.find((r) => r.id === id) ?? { id, employeeId, period, overtimeHours: 0, unpaidAbsenceDays: 0 };
    const next = { ...current, [field]: value, _pending: 1 as const };
    await db.transaction('rw', db.attendance, db.outbox, async () => {
      await db.attendance.put(next);
      await syncManager.enqueue('attendance', 'record', { employeeId, period, overtimeHours: next.overtimeHours, unpaidAbsenceDays: next.unpaidAbsenceDays });
    });
  };

  return (
    <Card title="Attendance" actions={<input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} style={{ width: 'auto' }} />}>
      {locked && <p className="error">The pay run for {period} is approved - attendance is locked.</p>}
      <table>
        <thead><tr><th>Employee</th><th className="num">Overtime h</th><th className="num">Unpaid absence d</th></tr></thead>
        <tbody>
          {employees.map((e) => {
            const r = records.find((x) => x.employeeId === e.id);
            return (
              <tr key={e.id}>
                <td>{e.employeeCode}{r?._pending ? ' •' : ''}</td>
                {(['overtimeHours', 'unpaidAbsenceDays'] as const).map((field) => (
                  <td key={field} className="num">
                    <input
                      type="number" min={0} step={field === 'overtimeHours' ? 0.5 : 0.5} disabled={!!locked}
                      defaultValue={r?.[field] ?? 0} key={`${period}-${r?.[field] ?? 0}`}
                      onBlur={(ev) => Number(ev.target.value) !== (r?.[field] ?? 0) && void save(e.id, field, Number(ev.target.value))}
                      style={{ width: '6rem', textAlign: 'right' }}
                    />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}
