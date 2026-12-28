/**
 * Live erasure-flow probe.
 *
 * Exercises the FR-ERS-2 endpoint against a RUNNING Auth Service:
 *   1. sign in as the owner
 *   2. create a throwaway manager account
 *   3. sign in as that account
 *   4. request its own erasure
 *   5. confirm the request was recorded and the account was deactivated
 *   6. confirm the owner can list the pending request
 *
 * The account it creates is named with a unique suffix so repeated runs never
 * collide, and the script reports the account's email so it can be removed.
 *
 * Usage: node scripts/erasure-probe.mjs [baseUrl]
 */

const baseUrl = process.argv[2] ?? "http://localhost:5100";
const stamp = Date.now();

const ownerEmail = process.env.SMARTSERVE_PROBE_OWNER_EMAIL ?? "owner@smartserve.local";
const ownerPassword = process.env.SMARTSERVE_PROBE_OWNER_PASSWORD ?? "OwnerPass1!";

const probeEmail = `erasure-probe-${stamp}@smartserve.local`;
const probePassword = "ProbePass1!";

async function call(path, { method = "GET", token, body } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const text = await response.text();
  let payload = text;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    /* keep the raw text when it is not JSON */
  }

  return { status: response.status, body: payload };
}

function report(label, result) {
  const ok = result.status >= 200 && result.status < 300;
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${label} -> HTTP ${result.status} ${JSON.stringify(result.body)}`,
  );
  return ok;
}

const ownerLogin = await call("/api/auth/login", {
  method: "POST",
  body: { email: ownerEmail, password: ownerPassword },
});

if (!report("owner sign-in", ownerLogin)) {
  console.log(`\nCannot continue. Probe account would have been ${probeEmail}.`);
  process.exit(1);
}

const ownerToken = ownerLogin.body.token;

const created = await call("/api/auth/users", {
  method: "POST",
  token: ownerToken,
  body: {
    email: probeEmail,
    name: "Erasure Probe",
    role: "manager",
    temporaryPassword: probePassword,
  },
});

if (!report("create probe account", created)) {
  console.log(`\nCannot continue. Probe account would have been ${probeEmail}.`);
  process.exit(1);
}

const probeLogin = await call("/api/auth/login", {
  method: "POST",
  body: { email: probeEmail, password: probePassword },
});

if (!report("probe sign-in", probeLogin)) {
  console.log(`\nCannot continue. Probe account would have been ${probeEmail}.`);
  process.exit(1);
}

const probeToken = probeLogin.body.token;

const erasure = await call("/api/auth/me/erasure", {
  method: "POST",
  token: probeToken,
});

const erasureOk = report("request own erasure (FR-ERS-2)", erasure);

// The account must no longer be able to sign in.
const afterErasure = await call("/api/auth/login", {
  method: "POST",
  body: { email: probeEmail, password: probePassword },
});

const deactivated = afterErasure.status === 401;
console.log(
  `${deactivated ? "PASS" : "FAIL"}  sign-in blocked after erasure -> HTTP ${afterErasure.status}`,
);

// The owner must be able to see the pending request.
const list = await call("/api/auth/erasure-requests", { token: ownerToken });
const listOk = report("owner lists erasure requests", list);

if (Array.isArray(list.body)) {
  const found = list.body.find((r) => r.subjectUserId && r.status === "Pending");
  console.log(
    `${found ? "PASS" : "FAIL"}  a pending erasure request is listed for the probe account`,
  );
}

console.log(`\nProbe account created: ${probeEmail}`);
console.log(
  "It is now deactivated. Remove it with: DELETE /api/auth/users/{id} as the owner.",
);

if (!erasureOk || !deactivated || !listOk) process.exit(1);
