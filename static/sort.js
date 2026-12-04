/* Client-side payment sorting helpers for the OrbitGate dashboard. */

function compareValue(a, b, key) {
  if (key === "amount") {
    const na = Number(a && a.amount);
    const nb = Number(b && b.amount);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  }
  const field = key === "created" ? "created_at" : key;
  const va = String((a && a[field]) ?? "");
  const vb = String((b && b[field]) ?? "");
  return va.localeCompare(vb);
}

export function sortPayments(payments, key, dir) {
  const list = Array.isArray(payments) ? payments.slice() : [];
  if (!key || !dir) return list;
  const sign = dir === "desc" ? -1 : 1;
  return list.sort((a, b) => compareValue(a, b, key) * sign);
}
