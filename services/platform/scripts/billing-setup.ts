// Gives each paid plan an id at the configured billing provider.
//
//   npm run billing:setup -w @speccore/platform                       create missing plans (Razorpay and Paddle)
//   npm run billing:setup -w @speccore/platform -- set <product> <plan> <id>   record an id made in the provider's dashboard
//
// Razorpay accounts that cannot bill in a plan's currency can override the charge, e.g.
//   BILLING_PRICE_OVERRIDES=easydocparse.pro=170000:INR,easydocparse.scale=760000:INR
import { coreMigrations, createDb, migrate, setProviderRef } from "@speccore/core";
import { loadConfig } from "../src/config";
import { loadLocalEnv } from "../src/env";

loadLocalEnv();
const provider = (process.env.BILLING_PROVIDER ?? "none").toLowerCase();
const db = createDb(loadConfig().databaseUrl);
await migrate(db, [coreMigrations]);

const [command, product, plan, ref] = process.argv.slice(2);
if (command === "set") {
  if (!product || !plan || !ref) throw new Error("Usage: billing:setup -- set <product> <plan> <provider plan id>");
  if (!(await setProviderRef(db, product, plan, provider, ref))) throw new Error(`No plan "${plan}" for product "${product}".`);
  console.log(`${product}/${plan} -> ${provider} ${ref}`);
} else if (provider === "paddle") {
  // One Paddle product per plan, each with one monthly price. PADDLE_SANDBOX=true uses the sandbox account.
  const base = process.env.PADDLE_SANDBOX === "true" ? "https://sandbox-api.paddle.com" : "https://api.paddle.com";
  const paddle = async (path: string, body: unknown): Promise<Record<string, any>> => {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.PADDLE_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) throw new Error(json.error?.detail ?? `HTTP ${res.status}`);
    return json.data;
  };
  const plans = await db.query(
    `select pl.product, pl.name, pl.price_cents, pl.currency, pl.included, pr.name as product_name, pr.unit
       from plans pl join products pr on pr.id = pl.product
      where pl.price_cents > 0 and not (pl.provider_refs ? 'paddle') order by pl.product, pl.position`,
  );
  if (!plans.rowCount) console.log("Every paid plan already has a Paddle price id. Nothing to do.");
  for (const row of plans.rows) {
    const title = `${row.product_name} ${row.name[0].toUpperCase()}${row.name.slice(1)}`;
    try {
      const made = await paddle("/products", {
        name: title,
        tax_category: "saas",
        description: `${row.included} ${row.unit} a month.`,
        custom_data: { product: row.product, plan: row.name },
      });
      const price = await paddle("/prices", {
        product_id: made.id,
        description: `${title}, monthly`,
        unit_price: { amount: String(row.price_cents), currency_code: row.currency },
        billing_cycle: { interval: "month", frequency: 1 },
        quantity: { minimum: 1, maximum: 1 },
      });
      await setProviderRef(db, row.product, row.name, "paddle", price.id);
      console.log(`${row.product}/${row.name} -> ${price.id} (${row.price_cents / 100} ${row.currency} a month)`);
    } catch (err) {
      console.error(`${row.product}/${row.name}: Paddle refused (${err instanceof Error ? err.message : err}).`);
      process.exitCode = 1;
    }
  }
} else if (provider !== "razorpay") {
  console.log(`Automatic plan creation is built for Razorpay and Paddle. For ${provider}, create the price in its dashboard, then run:`);
  console.log("  npm run billing:setup -w @speccore/platform -- set <product> <plan> <id>");
} else {
  const overrides = new Map(
    (process.env.BILLING_PRICE_OVERRIDES ?? "")
      .split(",")
      .map((entry) => entry.trim().split("=", 2))
      .filter((pair): pair is [string, string] => Boolean(pair[0] && pair[1])),
  );
  const auth = `Basic ${Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64")}`;
  const plans = await db.query(
    `select pl.product, pl.name, pl.price_cents, pl.currency, pr.name as product_name
       from plans pl join products pr on pr.id = pl.product
      where pl.price_cents > 0 and not (pl.provider_refs ? 'razorpay') order by pl.product, pl.position`,
  );
  if (!plans.rowCount) console.log("Every paid plan already has a Razorpay plan id. Nothing to do.");
  for (const row of plans.rows) {
    const [amount, currency] = (overrides.get(`${row.product}.${row.name}`) ?? `${row.price_cents}:${row.currency}`).split(":");
    const res = await fetch("https://api.razorpay.com/v1/plans", {
      method: "POST",
      headers: { authorization: auth, "content-type": "application/json" },
      body: JSON.stringify({
        period: "monthly",
        interval: 1,
        item: { name: `${row.product_name} ${row.name}`, amount: Number(amount), currency },
        notes: { product: row.product, plan: row.name },
      }),
    });
    const body = (await res.json()) as Record<string, any>;
    if (!res.ok) {
      console.error(`${row.product}/${row.name}: Razorpay refused (${body.error?.description ?? res.status}).`);
      process.exitCode = 1;
      continue;
    }
    await setProviderRef(db, row.product, row.name, "razorpay", body.id);
    console.log(`${row.product}/${row.name} -> ${body.id} (${Number(amount) / 100} ${currency} a month)`);
  }
}
await db.end();
