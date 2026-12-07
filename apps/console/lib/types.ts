export interface Account {
  id: string;
  email: string;
  name: string | null;
  role: "customer" | "operator";
}

export interface ProductSummary {
  id: string;
  name: string;
  unit: string;
  url: string | null;
  customers: number;
  paying: number;
  units_30d: number;
  mrr: Record<string, number>;
}

export interface UsageDay {
  day: string;
  units: number;
}

export interface BillingEvent {
  id: string;
  provider: string;
  type: string;
  account_id: string | null;
  email: string | null;
  product: string | null;
  plan: string | null;
  amount_cents: number | null;
  currency: string | null;
  received_at: string;
}

export interface Overview {
  accounts: number;
  new_accounts_30d: number;
  products: number;
  paying: number;
  past_due: number;
  mrr: Record<string, number>;
  usage: UsageDay[];
  product_summaries: ProductSummary[];
  events: BillingEvent[];
}

export interface PlanRow {
  name: string;
  included: number;
  daily?: number;
  overage: boolean;
  overageCapMultiple?: number;
  priceCents: number;
  currency: string;
  providerRefs: Record<string, string>;
  customers: number;
}

export interface ProductDetail extends ProductSummary {
  plans: PlanRow[];
  usage: UsageDay[];
}

export interface CustomerRow {
  id: string;
  email: string;
  name: string | null;
  role: string;
  created_at: string;
  subscriptions: Array<{ product: string; plan: string; status: string }>;
  units_30d: number;
}

export interface CustomerDetail {
  account: Account;
  subscriptions: Array<{
    product: string;
    plan: string;
    status: string;
    provider: string | null;
    current_period_end: string | null;
    usage: { month: number; day: number };
    keys: Array<{ id: string; name: string; prefix: string; created_at: string; last_used_at: string | null; expires_at: string | null }>;
  }>;
  events: BillingEvent[];
  emails: EmailRow[];
}

export interface EmailRow {
  id: string;
  account_id: string | null;
  product: string | null;
  kind: string;
  recipient: string;
  subject: string;
  status: "sent" | "failed";
  error: string | null;
  provider: string;
  created_at: string;
}

export interface Settings {
  identity: { provider: string; safe_for_production: boolean };
  billing: {
    provider: string | null;
    webhook_path: string | null;
    plans: Array<{ product: string; plan: string; price_cents: number; currency: string; ready: boolean }>;
  };
  email: { provider: string | null; from: string | null };
  operators: string[];
  allowed_origins: string[];
}
