import { Router } from 'express';
import { parseJson, pool } from '../db/pool';
import { NotFoundError } from '../errors';
import { ah } from '../http/context';

export const domainRouter = Router();

/** Totals per pay component across a run (input for GL posting and statutory returns). */
domainRouter.get(
  '/payruns/:id/summary',
  ah(async (req, res) => {
    const [run] = await pool.query('SELECT * FROM pay_runs WHERE id = ?', [req.params.id]);
    if (!run) throw new NotFoundError('Pay run');
    const slips: Array<{ items: unknown; currency: string }> = await pool.query('SELECT line_items AS items, currency FROM payslips WHERE pay_run_id = ?', [run.id]);
    const totals = new Map<string, { code: string; name: string; kind: string; currency: string; amount: number }>();
    for (const s of slips) {
      for (const l of parseJson<Array<{ code: string; name: string; kind: string; amount: number }>>(s.items)) {
        const key = `${s.currency}:${l.code}`;
        const t = totals.get(key) ?? { code: l.code, name: l.name, kind: l.kind, currency: s.currency, amount: 0 };
        t.amount += l.amount;
        totals.set(key, t);
      }
    }
    res.json({ run, components: [...totals.values()] });
  }),
);

/**
 * Suggested GL journal for the run (SYSCOHADA-style accounts). Hand this to the
 * ledger system; account codes are configurable placeholders.
 */
domainRouter.get(
  '/payruns/:id/journal',
  ah(async (req, res) => {
    const rows: Array<{ currency: string; gross: number; tax: number; see: number; ser: number; net: number }> = await pool.query(
      `SELECT currency, SUM(gross) AS gross, SUM(income_tax) AS tax, SUM(social_employee) AS see, SUM(social_employer) AS ser, SUM(net) AS net
       FROM payslips WHERE pay_run_id = ? GROUP BY currency`,
      [req.params.id],
    );
    const journal = rows.map((r) => {
      const gross = Number(r.gross), tax = Number(r.tax), see = Number(r.see), ser = Number(r.ser), net = Number(r.net);
      const other = gross - net - tax - see;
      return {
        currency: r.currency,
        lines: [
          { account: '661', label: 'Salaries expense', debit: gross, credit: 0 },
          { account: '664', label: 'Employer social charges', debit: ser, credit: 0 },
          { account: '422', label: 'Net pay due to staff', debit: 0, credit: net },
          { account: '447', label: 'Income tax withheld', debit: 0, credit: tax },
          { account: '431', label: 'Social security payable', debit: 0, credit: see + ser },
          ...(other ? [{ account: '425', label: 'Other payroll deductions', debit: 0, credit: other }] : []),
        ],
      };
    });
    res.json({ payRunId: req.params.id, journal });
  }),
);
