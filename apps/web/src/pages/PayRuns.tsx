import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { formatMinor } from '@payroll/shared';
import { Card, Empty, Field, PendingTag } from '../components/ui';
import { db } from '../db/local';
import { getSession } from '../sync/session';
import { syncManager } from '../sync/manager';

export function PayRuns() {
  const runs = useLiveQuery(() => db.payruns.orderBy('period').reverse().toArray(), [], []);
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [payDate, setPayDate] = useState(`${period}-28`);
  const exists = runs.some((r) => r.period === period);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const id = crypto.randomUUID();
    await db.transaction('rw', db.payruns, db.outbox, async () => {
      await db.payruns.put({ id, period, payDate, status: 'DRAFT', employeeCount: 0, totalGross: 0, totalNet: 0, totalEmployerCost: 0, createdBy: getSession().actorId, approvedBy: null, _pending: 1 });
      await syncManager.enqueue('payrun', 'create', { id, period, payDate }, { table: 'payruns', id });
    });
  };

  return (
    <>
      <Card title="Pay runs">
        {runs.length === 0 && <Empty>No pay runs yet.</Empty>}
        <table>
          <thead><tr><th>Period</th><th>Status</th><th className="num">Staff</th><th className="num">Gross</th><th className="num">Net</th><th className="num">Employer cost</th></tr></thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id}>
                <td><Link to={`/runs/${r.id}`}>{r.period}</Link> <PendingTag pending={r._pending} /></td>
                <td><span className={`tag ${r.status === 'DRAFT' ? 'tag-warn' : 'tag-ok'}`}>{r.status}</span></td>
                <td className="num">{r.employeeCount}</td>
                <td className="num">{formatMinor(r.totalGross, 'USD')}</td>
                <td className="num">{formatMinor(r.totalNet, 'USD')}</td>
                <td className="num">{formatMinor(r.totalEmployerCost, 'USD')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="Prepare a pay run">
        <form className="form" onSubmit={create}>
          <div className="grid">
            <Field label="Period"><input type="month" value={period} onChange={(e) => (setPeriod(e.target.value), setPayDate(`${e.target.value}-28`))} /></Field>
            <Field label="Pay date"><input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} /></Field>
          </div>
          <button className="primary" disabled={exists}>{exists ? 'Run already exists' : 'Compute draft'}</button>
          <p className="muted">Payslips are computed on the server from the latest synced master data and attendance. A different user with the APPROVER role must approve the run.</p>
        </form>
      </Card>
    </>
  );
}
