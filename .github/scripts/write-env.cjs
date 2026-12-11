// Writes the packaged .env from GitHub Secrets (shared by the macOS and Windows installer jobs).
const fs = require("node:fs");
const keys = [
  "PORT", "ADMIN_PIN", "MIDTRANS_ENV", "MIDTRANS_IS_PRODUCTION",
  "MIDTRANS_SERVER_KEY", "MIDTRANS_CLIENT_KEY",
  "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET_NAME", "R2_PUBLIC_URL", "GALLERY_BASE_URL"
];
const crypto = require("node:crypto");
const errors = [];
const values = {};
for (const k of keys) {
  // Buang spasi/baris baru yang ikut ter-paste di GitHub Secrets.
  const v = (process.env[k] || "").trim();
  if (!v) continue;
  if (/[\r\n]/.test(v)) errors.push(`${k} berisi lebih dari satu baris`);
  values[k] = v;
}
// Kunci R2 harus berpasangan & berformat hex (ID 32, secret 64 karakter).
if (values.R2_ACCESS_KEY_ID && !/^[a-f0-9]{32}$/i.test(values.R2_ACCESS_KEY_ID)) errors.push("R2_ACCESS_KEY_ID bukan 32 karakter hex");
if (values.R2_SECRET_ACCESS_KEY && !/^[a-f0-9]{64}$/i.test(values.R2_SECRET_ACCESS_KEY)) errors.push("R2_SECRET_ACCESS_KEY bukan 64 karakter hex");
if (errors.length) {
  for (const e of errors) console.error(`::error::Secret tidak valid: ${e}`);
  process.exit(1);
}
// Sidik jari (bukan nilai) untuk mencocokkan dengan .env lokal tanpa membuka rahasia.
for (const k of ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"]) {
  if (values[k]) console.log(`${k}: panjang ${values[k].length}, sidik ${crypto.createHash("sha256").update(values[k]).digest("hex").slice(0, 8)}`);
}
const lines = Object.entries(values).map(([k, v]) => `${k}=${v}`);
fs.writeFileSync(".env", lines.join("\n") + "\n");
