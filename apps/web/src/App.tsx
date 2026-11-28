import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout, type NavItem } from './components/Layout';
import { Attendance } from './pages/Attendance';
import { EmployeeForm } from './pages/EmployeeForm';
import { Employees } from './pages/Employees';
import { PayRunDetail } from './pages/PayRunDetail';
import { PayRuns } from './pages/PayRuns';
import { Payslip } from './pages/Payslip';
import { Settings } from './pages/Settings';
import { SyncIssues } from './pages/SyncIssues';

const NAV: NavItem[] = [
  { to: '/', label: 'Pay runs' },
  { to: '/employees', label: 'Employees' },
  { to: '/attendance', label: 'Attendance' },
  { to: '/sync', label: 'Sync' },
  { to: '/settings', label: 'Settings' },
];

export function App() {
  return (
    <Layout title="Payroll Core" nav={NAV}>
      <Routes>
        <Route path="/" element={<PayRuns />} />
        <Route path="/runs/:id" element={<PayRunDetail />} />
        <Route path="/slips/:id" element={<Payslip />} />
        <Route path="/employees" element={<Employees />} />
        <Route path="/employees/:id" element={<EmployeeForm />} />
        <Route path="/attendance" element={<Attendance />} />
        <Route path="/sync" element={<SyncIssues />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
