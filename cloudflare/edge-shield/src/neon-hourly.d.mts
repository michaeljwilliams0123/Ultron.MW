import type { Client } from 'pg';
import type { Env } from './lib';
import type { readSchedulerMain } from './scheduler-github';

export function schedulerFire(stamp: number, now?: number): number;
export function runNeonHour(fire: number, env: Env,
  read: () => ReturnType<typeof readSchedulerMain>,
  open: (connection: string) => Promise<Client>): Promise<void>;
