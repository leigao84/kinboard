"use client";

import { useQuery } from "@tanstack/react-query";
import type { ScheduledBackupStatus } from "@/lib/scheduled-backup/runner";

export interface ScheduledBackupAnswer {
  /** Null on a git install, without a backup folder, and for every family but the install's operator. */
  status: ScheduledBackupStatus | null;
  /** This install could back itself up, but has no folder for it. */
  noFolder: boolean;
}

/**
 * The scheduled backups (lib/scheduled-backup/). Asked
 * again every few seconds while a backup runs, so "Back up now" shows its end.
 */
export function useScheduledBackup() {
  return useQuery({
    queryKey: ["scheduled-backup"],
    queryFn: async (): Promise<ScheduledBackupAnswer> => {
      const r = await fetch("/api/scheduled-backup");
      if (!r.ok) return { status: null, noFolder: false };
      const body = (await r.json()) as { scheduledBackup?: ScheduledBackupStatus | null; noFolder?: boolean };
      return { status: body.scheduledBackup ?? null, noFolder: body.noFolder === true };
    },
    refetchInterval: (q) => (q.state.data?.status?.running ? 3000 : 60_000),
    staleTime: 30_000,
    retry: 1,
  });
}
