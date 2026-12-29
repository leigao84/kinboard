import { useFamilyStore } from "@/stores/family-store";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePocketMoneyAccounts } from "./use-pocket-money-accounts";
import { isPinRequired, relockSettings } from "@/lib/pin-session";
import { PinLimitedError, pinWaitMinutes } from "@/lib/sign-in-failures";
import type {
  PocketMoneyWithdrawalRequest,
  PocketMoneyWithdrawalRequestInsert,
} from "@/types/database";

const KEY = "pocket-money-withdrawal-requests";

export function useWithdrawalRequests(
  accountId: string | undefined,
  // "decided": approved or denied. `limit`: the newest so many.
  status?: "pending" | "approved" | "denied" | "decided",
  limit?: number,
) {
  const { family } = useFamilyStore();
  return useQuery({
    queryKey: [KEY, accountId, status ?? "all", limit ?? "all"],
    enabled: Boolean(accountId),
    queryFn: async (): Promise<PocketMoneyWithdrawalRequest[]> => {
      const params = new URLSearchParams({ family_id: family?.id ?? "" });
      if (status) params.set("status", status);
      if (limit !== undefined) params.set("limit", String(limit));
      const url = `/api/pocket-money/accounts/${accountId}/withdrawal-requests?${params}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`requests: ${r.status}`);
      return ((await r.json()) as { requests: PocketMoneyWithdrawalRequest[] }).requests;
    },
  });
}

export function useCreateWithdrawalRequest() {
  const { family } = useFamilyStore();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      accountId,
      input,
    }: {
      accountId: string;
      input: Omit<PocketMoneyWithdrawalRequestInsert, "account_id" | "status">;
    }) => {
      const r = await fetch(`/api/pocket-money/accounts/${accountId}/withdrawal-requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, family_id: family?.id }),
      });
      if (!r.ok) {
        // The server's code (already_requested, ...) is what the screen words.
        const err = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `create request: ${r.status}`);
      }
      return ((await r.json()) as { request: PocketMoneyWithdrawalRequest }).request;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: [KEY, vars.accountId] });
    },
  });
}

export function useDecideWithdrawalRequest() {
  const { family } = useFamilyStore();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      status,
      parent_decided_by_person_id,
    }: {
      id: string;
      status: "approved" | "denied";
      parent_decided_by_person_id?: string;
    }) => {
      const r = await fetch(`/api/pocket-money/withdrawal-requests/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, parent_decided_by_person_id, family_id: family?.id }),
      });
      // The server wants the PIN again (RFC-010 §3.5): PinGuard re-prompts
      // and says why, so this is not an error to toast as well.
      if (await isPinRequired(r)) {
        relockSettings();
        return false;
      }
      if (!r.ok) {
        const err = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `decide: ${r.status}`);
      }
      return true;
    },
    onSuccess: (decided) => {
      if (!decided) return;
      qc.invalidateQueries({ queryKey: [KEY] });
      // Cross-invalidate the accounts query — an approved withdrawal
      // changes balance_cents. Keep this string in sync with the KEY
      // constant in use-pocket-money-accounts.ts.
      qc.invalidateQueries({ queryKey: ["pocket-money-accounts"] });
    },
  });
}

/**
 * A parent's Ja / Nein on the Taschengeld page (page audit 2026-12-11): the
 * PIN typed for this decision goes with it, is checked by the route (rate
 * limited as /api/pin) and stored nowhere. Errors are the server's codes
 * (pin_required, pin_wrong, already_decided, ...), for the screen to word --
 * unlike useDecideWithdrawalRequest, which hands a refusal to PinGuard.
 */
export function useDecideMoneyRequest() {
  const { family } = useFamilyStore();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, status, pin }: { id: string; status: "approved" | "denied"; pin?: string }) => {
      const r = await fetch(`/api/pocket-money/withdrawal-requests/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pin ? { status, pin, family_id: family?.id } : { status, family_id: family?.id }),
      });
      if (!r.ok) {
        const err = (await r.json().catch(() => ({}))) as { error?: string };
        if (err.error === "rate_limited") throw new PinLimitedError(pinWaitMinutes(r));
        throw new Error(err.error ?? `decide: ${r.status}`);
      }
    },
    // A refused approval may have denied the request (not enough money any
    // more) or found it answered: refetch either way.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: [KEY] });
      qc.invalidateQueries({ queryKey: ["pocket-money-accounts"] });
    },
  });
}

/** A child takes back their own waiting request: no PIN, nothing was booked. */
export function useWithdrawMoneyRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/pocket-money/withdrawal-requests/${id}/withdraw`, { method: "POST" });
      if (!r.ok) {
        const err = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? `withdraw: ${r.status}`);
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [KEY] }),
  });
}

/**
 * Family-wide count of spend requests waiting on a parent.
 *
 * Approval lives on the pocket-money settings screen, which a parent has
 * no reason to open on a normal day — so a child's request could sit
 * unnoticed indefinitely, with the child assuming they'd been ignored.
 * This feeds the navigation badge, making a waiting request visible from
 * anywhere in the app.
 *
 * One query per account rather than a bespoke aggregate endpoint: a
 * household has a handful of children, the per-account queries are
 * already cached for the screens that show them, and this reuses that
 * cache instead of adding a second source of truth.
 */
export function usePendingWithdrawalCount(): number {
  const { family } = useFamilyStore();
  const { data: accounts = [] } = usePocketMoneyAccounts();

  const results = useQueries({
    queries: accounts.map((account) => ({
      queryKey: [KEY, account.id, "pending"],
      queryFn: async (): Promise<PocketMoneyWithdrawalRequest[]> => {
        const r = await fetch(
          `/api/pocket-money/accounts/${account.id}/withdrawal-requests?status=pending&family_id=${family?.id ?? ""}`,
        );
        if (!r.ok) throw new Error(`requests: ${r.status}`);
        return ((await r.json()) as { requests: PocketMoneyWithdrawalRequest[] })
          .requests;
      },
      staleTime: 30_000,
    })),
  });

  return results.reduce((sum, r) => sum + (r.data?.length ?? 0), 0);
}
