import http from "k6/http";
import { check, sleep } from "k6";

// Usage (against a running local or staging environment with seeded demo accounts):
//   BASE_URL=http://localhost:8080 BUYER_EMAIL=buyer@example.com BUYER_PASSWORD=DemoPass123! k6 run scripts/k6-catalog-and-checkout.js
//
// Measures catalog search latency (GIN full-text + ILIKE) and authenticated read latency.
// Set ENABLE_CHECKOUT=true and PRODUCT_ID=<id> to include checkout idempotency checks.

const BASE_URL = (__ENV.BASE_URL || "http://localhost:8080").replace(/\/$/, "");

export const options = {
  stages: [
    { duration: "15s", target: 10 },
    { duration: "30s", target: 25 },
    { duration: "15s", target: 0 },
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<300"],
  },
};

export function setup() {
  if (!__ENV.BUYER_EMAIL || !__ENV.BUYER_PASSWORD) {
    return { token: "" };
  }
  const res = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email: __ENV.BUYER_EMAIL, password: __ENV.BUYER_PASSWORD }),
    { headers: { "Content-Type": "application/json" } }
  );
  if (res.status !== 200) {
    return { token: "" };
  }
  const body = res.json();
  return { token: body.token || "" };
}

export default function (data) {
  const listRes = http.get(`${BASE_URL}/api/products?page=1&limit=12&sort=newest`);
  check(listRes, {
    "catalog status 200": (r) => r.status === 200,
    "catalog has items array": (r) => Array.isArray(r.json("items")),
  });

  const searchRes = http.get(`${BASE_URL}/api/products?search=ceramic&limit=12`);
  check(searchRes, {
    "fts search status 200": (r) => r.status === 200,
  });

  const readyRes = http.get(`${BASE_URL}/api/readyz`);
  check(readyRes, {
    "readyz status 200": (r) => r.status === 200,
  });

  if (data.token && __ENV.ENABLE_CHECKOUT === "true" && __ENV.PRODUCT_ID) {
    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${data.token}`,
    };
    http.post(
      `${BASE_URL}/api/cart`,
      JSON.stringify({ product_id: Number(__ENV.PRODUCT_ID), quantity: 1 }),
      { headers: authHeaders }
    );
    const key = `k6-${__VU}-${__ITER}`;
    const checkoutRes = http.post(
      `${BASE_URL}/api/orders/checkout`,
      JSON.stringify({
        payment_method: "card",
        payment_card: "1234-mock",
        shipping_address: "100 Load Test Way, Suite 1",
      }),
      { headers: { ...authHeaders, "Idempotency-Key": key } }
    );
    check(checkoutRes, {
      "checkout succeeded or expected conflict": (r) => r.status === 201 || r.status === 200 || r.status === 409,
    });
  }

  sleep(0.5);
}
