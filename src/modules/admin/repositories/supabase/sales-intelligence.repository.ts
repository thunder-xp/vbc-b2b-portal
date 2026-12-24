import "server-only";
import { createClient } from "@/src/lib/supabase/server";
import type { Value } from "../../types/sales-intelligence";

export type Fact = {
  id: string;
  name: string;
  manager: string | null;
  momentum: string | null;
  curr: boolean;
  active: boolean;
  viewed: boolean;
  cart: boolean;
  gap: boolean;
  checkout: boolean;
  completed: number;
  orders: number;
  amount: Value;
  observed: Value;
  elapsed: Value;
};
export type Match = {
  company_id: string;
  num: string;
  amount: Value;
  history_amount: Value;
  link: "direct" | "additional" | "missing";
  technical: string | null;
  invoiced: boolean;
};
export type Snapshot = {
  asOf: string;
  previousFrom: string;
  previousTo: string;
  sync: "idle" | "running" | "failed" | "completed" | null;
  facts: Fact[];
  days: { day: string; orders: number; amount: Value }[];
  matches: Match[];
};

export async function readSalesSnapshot(range: {
  from: string;
  to: string;
}): Promise<Snapshot> {
  const db = await createClient();
  const { data, error } = await db.rpc("b2b_sales_intelligence_v1", {
    p_from: range.from,
    p_to: range.to,
  });
  if (
    error ||
    !data ||
    !Array.isArray(data.facts) ||
    !Array.isArray(data.days) ||
    !Array.isArray(data.matches)
  )
    throw new Error("Sales intelligence snapshot unavailable");
  return data as Snapshot;
}
