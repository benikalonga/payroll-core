import { payrollCommands } from '../domain/payroll';
import type { CommandRegistry } from './engine';

export const registry: CommandRegistry = {
  ...payrollCommands,
};
