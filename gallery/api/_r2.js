// Kode di gallery/ adalah ES module (gallery/package.json "type": "module"), konsisten saat build & runtime Vercel.
// Akses privat ke bucket Cloudflare R2 lewat S3 API (AWS Signature V4).
// File berawalan "_" tidak dijadikan endpoint oleh Vercel, hanya dipakai bersama.
// Tanpa dependency: cukup node:crypto + fetch bawaan Node 18+.
import crypto from 'node:crypto';

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

// URI-encode per segmen sesuai aturan S3 (garis miring tetap utuh).
function encodeKey(key) {
  return key
    .split('/')
    .map((segment) =>
      encodeURIComponent(segment).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
    )
    .join('/');
}

export function isR2Configured() {
  const env = process.env;
  return Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET_NAME);
}

/**
 * Ambil objek dari R2. Memakai kredensial (bucket boleh privat) bila tersedia,
 * selain itu jatuh ke URL publik R2_PUBLIC_URL (kompatibilitas lama).
 * @param {string} key contoh: sessions/<token>/composite.jpg
 * @param {{ range?: string, noStore?: boolean }} [options]
 * @returns {Promise<Response>}
 */
export async function fetchR2Object(key, options = {}) {
  const cleanKey = String(key).replace(/^\/+/, '');
  const extraHeaders = {};
  if (options.range) extraHeaders.Range = options.range;
  const fetchOptions = options.noStore ? { cache: 'no-store' } : {};

  if (!isR2Configured()) {
    const publicBase = (process.env.R2_PUBLIC_URL || '').replace(/\/+$/, '');
    if (!publicBase) {
      throw new Error('Kredensial R2 belum diatur di environment Vercel');
    }
    return fetch(`${publicBase}/${encodeKey(cleanKey)}`, { ...fetchOptions, headers: extraHeaders });
  }

  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;
  const host = `${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${encodeKey(R2_BUCKET_NAME)}/${encodeKey(cleanKey)}`;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = 'UNSIGNED-PAYLOAD';
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'GET',
    canonicalUri,
    '',
    `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`,
    signedHeaders,
    payloadHash
  ].join('\n');

  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${R2_SECRET_ACCESS_KEY}`, dateStamp), 'auto'), 's3'), 'aws4_request');
  const signature = hmac(signingKey, stringToSign).toString('hex');

  return fetch(`https://${host}${canonicalUri}`, {
    ...fetchOptions,
    headers: {
      ...extraHeaders,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: `AWS4-HMAC-SHA256 Credential=${R2_ACCESS_KEY_ID}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    }
  });
}

