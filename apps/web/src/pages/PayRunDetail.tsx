import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useParams } from 'react-router-dom';
import { canApprove, formatMinor } from '@payroll/shared';
import { Card, Empty, Stat } from '../components/ui';
import { db } from '../db/local';
import { getSession } from '../sync/session';
import { syncManager } from '../sync/manager';

export function PayRunDetail() {
  const { id = '' } = useParams();
  const run = useLiveQuery(() => db.payruns.get(id), [id]);
  const slips = useLiveQuery(() => db.payslips.where('payRunId').equals(id).sortBy('employeeCode'), [id], []);
  if (!run) return <Empty>Loading…</Empty>;
  const s = getSession();
  const blocker = canApprove(run, s.actorId, s.roles.split(','));
  const act = (op: 'recompute' | 'approve' | 'markPaid') => void syncManager.enqueue('payrun', op, { id });
  const warnings = slips.filter((x) => x.warnings.length);

  return (
    <>
      <Card title={`Pay run ${run.period}`} actions={<span className="tag">{run.status}</span>}>
        <div className="grid">
          <Stat label="Employees" value={run.employeeCount} />
          <Stat label="Gross" value={formatMinor(run.totalGross, 'USD')} />
          <Stat label="Net" value={formatMinor(run.totalNet, 'USD')} />
          <Stat label="Employer cost" value={formatMinor(run.totalEmployerCost, 'USD')} />
        </div>
        <div className="row" style={{ marginTop: '0.75rem' }}>
          {run.status === 'DRAFT' && <button onClick={() => act('recompute')}>Recompute</button>}
          {run.status === 'DRAFT' && <button className="primary" disabled={!!blocker} title={blocker ?? ''} onClick={() => act('approve')}>Approve</button>}
          {run.status === 'APPROVED' && <button className="primary" onClick={() => act('markPaid')}>Mark paid</button>}
          {blocker && run.status === 'DRAFT' && <span className="muted">{blocker}</span>}
        </div>
      </Card>
      {warnings.length > 0 && (
        <Card title="Warnings">
          <ul className="list">{warnings.map((w) => <li key={w.id}>{w.employeeCode}: {w.warnings.join('; ')}</li>)}</ul>
        </Card>
      )}
      <Card title="Payslips">
        <table>
          <thead><tr><th>Employee</th><th className="num">Gross</th><th className="num">Tax</th><th className="num">Social</th><th className="num">Net</th></tr></thead>
          <tbody>
            {slips.map((p) => (
              <tr key={p.id}>
                <td><Link to={`/slips/${encodeURIComponent(p.id)}`}>{p.employeeCode}</Link></td>
                <td className="num">{formatMinor(p.gross, p.currency)}</td>
                <td className="num">{formatMinor(p.incomeTax, p.currency)}</td>
                <td className="num">{formatMinor(p.socialEmployee, p.currency)}</td>
                <td className="num">{formatMinor(p.net, p.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
