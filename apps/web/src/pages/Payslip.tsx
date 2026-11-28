import { useLiveQuery } from 'dexie-react-hooks';
import { useParams } from 'react-router-dom';
import { formatMinor } from '@payroll/shared';
import { Card, Empty } from '../components/ui';
import { db } from '../db/local';

export function Payslip() {
  const { id = '' } = useParams();
  const data = useLiveQuery(async () => {
    const slip = await db.payslips.get(decodeURIComponent(id));
    if (!slip) return null;
    return { slip, run: await db.payruns.get(slip.payRunId), employee: await db.employees.get(slip.employeeId) };
  }, [id]);
  if (!data) return <Empty>Payslip not found on this device.</Empty>;
  const { slip, run, employee } = data;
  const fmt = (n: number) => formatMinor(n, slip.currency);
  return (
    <Card title={`Payslip · ${run?.period ?? ''}`} actions={<button onClick={() => window.print()}>Print</button>}>
      <p className="muted">ORG_NAME · {employee?.employeeCode} · {employee?.displayName} · {employee?.departmentCode} · pay date {run?.payDate}</p>
      <table>
        <thead><tr><th>Item</th><th>Type</th><th className="num">Amount</th></tr></thead>
        <tbody>
          {slip.lines.filter((l) => l.kind !== 'EMPLOYER').map((l) => (
            <tr key={l.code}><td>{l.name}</td><td>{l.kind}</td><td className="num">{l.kind === 'EARNING' ? fmt(l.amount) : `-${fmt(l.amount)}`}</td></tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={2}>Gross</td><td className="num">{fmt(slip.gross)}</td></tr>
          <tr><td colSpan={2}>Total deductions</td><td className="num">{fmt(slip.totalDeductions)}</td></tr>
          <tr><td colSpan={2}>Net pay</td><td className="num">{fmt(slip.net)}</td></tr>
        </tfoot>
      </table>
      <p className="muted">Employer contributions (not deducted): {fmt(slip.socialEmployer)}</p>
    </Card>
  );
}
