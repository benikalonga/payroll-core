import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatMinor } from '@payroll/shared';
import { Card, Empty, PendingTag } from '../components/ui';
import { db } from '../db/local';

export function Employees() {
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const departments = useLiveQuery(() => db.departments.toArray(), [], []);
  const employees = useLiveQuery(
    () =>
      db.employees
        .orderBy('employeeCode')
        .filter((e) => (!dept || e.departmentCode === dept) && (!q || `${e.employeeCode} ${e.displayName}`.includes(q.toUpperCase())))
        .toArray(),
    [q, dept],
    [],
  );
  return (
    <Card title={`Employees (${employees.length})`} actions={<Link to="/employees/new"><button className="primary">+ New</button></Link>}>
      <div className="row" style={{ marginBottom: '0.75rem' }}>
        <input placeholder="Search code…" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 2 }} />
        <select value={dept} onChange={(e) => setDept(e.target.value)} style={{ flex: 1 }}>
          <option value="">All departments</option>
          {departments.map((d) => <option key={d.id} value={d.code}>{d.name}</option>)}
        </select>
      </div>
      {employees.length === 0 && <Empty>No employees match.</Empty>}
      <table>
        <thead>
          <tr><th>Code</th><th>Label</th><th>Dept</th><th className="num">Base</th><th>Status</th></tr>
        </thead>
        <tbody>
          {employees.map((e) => (
            <tr key={e.id}>
              <td><Link to={`/employees/${e.id}`}>{e.employeeCode}</Link></td>
              <td>{e.displayName} <PendingTag pending={e._pending} /></td>
              <td>{e.departmentCode}</td>
              <td className="num">{formatMinor(e.baseSalary, e.currency)}</td>
              <td>{e.exitDate ? <span className="tag tag-warn">exits {e.exitDate}</span> : <span className="tag tag-ok">active</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
