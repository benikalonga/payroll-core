-- Payroll & HR bounded context. People are referenced by opaque codes only.

CREATE TABLE IF NOT EXISTS departments (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  cost_center VARCHAR(32) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pay_components (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  kind ENUM('EARNING', 'DEDUCTION') NOT NULL,
  calc ENUM('FIXED', 'PERCENT_OF_BASE') NOT NULL,
  default_value BIGINT NOT NULL,
  taxable TINYINT(1) NOT NULL DEFAULT 1,
  pensionable TINYINT(1) NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One active policy per currency. Brackets are JSON: [{"upTo": 10000 | null, "rateBps": 1500}, ...]
CREATE TABLE IF NOT EXISTS payroll_policies (
  currency CHAR(3) NOT NULL PRIMARY KEY,
  brackets JSON NOT NULL,
  social_employee_bps INT NOT NULL,
  social_employer_bps INT NOT NULL,
  social_ceiling BIGINT NOT NULL,
  standard_monthly_hours SMALLINT NOT NULL DEFAULT 173,
  overtime_multiplier_bps INT NOT NULL DEFAULT 15000
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS employees (
  id CHAR(36) NOT NULL PRIMARY KEY,
  employee_code VARCHAR(32) NOT NULL,
  display_name VARCHAR(64) NOT NULL,
  department_code VARCHAR(32) NOT NULL,
  base_salary BIGINT NOT NULL,
  currency CHAR(3) NOT NULL,
  hire_date DATE NOT NULL,
  exit_date DATE NULL,
  components JSON NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  updated_by VARCHAR(64) NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_employee_code (employee_code),
  CONSTRAINT fk_employee_dept FOREIGN KEY (department_code) REFERENCES departments (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attendance (
  employee_id CHAR(36) NOT NULL,
  period CHAR(7) NOT NULL,
  overtime_hours DECIMAL(6, 2) NOT NULL DEFAULT 0,
  unpaid_absence_days DECIMAL(4, 1) NOT NULL DEFAULT 0,
  recorded_by VARCHAR(64) NOT NULL,
  PRIMARY KEY (employee_id, period),
  CONSTRAINT fk_attendance_employee FOREIGN KEY (employee_id) REFERENCES employees (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pay_runs (
  id CHAR(36) NOT NULL PRIMARY KEY,
  period CHAR(7) NOT NULL,
  pay_date DATE NOT NULL,
  status ENUM('DRAFT', 'APPROVED', 'PAID') NOT NULL DEFAULT 'DRAFT',
  employee_count INT NOT NULL DEFAULT 0,
  total_gross BIGINT NOT NULL DEFAULT 0,
  total_net BIGINT NOT NULL DEFAULT 0,
  total_employer_cost BIGINT NOT NULL DEFAULT 0,
  created_by VARCHAR(64) NOT NULL,
  approved_by VARCHAR(64) NULL,
  approved_at DATETIME(3) NULL,
  paid_at DATETIME(3) NULL,
  computed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_payrun_period (period)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payslips (
  id CHAR(36) NOT NULL PRIMARY KEY,
  pay_run_id CHAR(36) NOT NULL,
  employee_id CHAR(36) NOT NULL,
  currency CHAR(3) NOT NULL,
  gross BIGINT NOT NULL,
  taxable BIGINT NOT NULL,
  income_tax BIGINT NOT NULL,
  social_employee BIGINT NOT NULL,
  social_employer BIGINT NOT NULL,
  net BIGINT NOT NULL,
  line_items JSON NOT NULL,
  warnings JSON NOT NULL,
  UNIQUE KEY uq_payslip (pay_run_id, employee_id),
  CONSTRAINT fk_payslip_run FOREIGN KEY (pay_run_id) REFERENCES pay_runs (id),
  CONSTRAINT fk_payslip_employee FOREIGN KEY (employee_id) REFERENCES employees (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
