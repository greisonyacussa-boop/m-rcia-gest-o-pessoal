/* eslint-disable @typescript-eslint/no-explicit-any */
// Envio de Web Push (RFC 8291 aes128gcm + VAPID RFC 8292) usando só o
// node:crypto, sem dependência nova.
//
// Configuração (variáveis de ambiente na Vercel, nunca no chat/código):
// - VITE_VAPID_PUBLIC_KEY: chave pública, embutida no build do navegador.
// - VAPID_PUBLIC_KEY: opcional no servidor; sem ela, usa a VITE_ acima.
// - VAPID_PRIVATE_KEY: chave privada, SOMENTE no servidor (sem prefixo
//   VITE_, que a exporia no navegador).
// - VAPID_SUBJECT: contato do emissor, ex.: mailto:voce@exemplo.com.
//
// Gere o par uma única vez, na sua máquina:
//   npx web-push generate-vapid-keys
// e cole cada chave na variável correspondente. Trocar o par invalida as
// assinaturas já cadastradas nos aparelhos (eles precisam recadastrar).

import { isTrustedPushEndpoint } from "./push-endpoint";
import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  randomBytes,
  sign as cryptoSign,
} from "node:crypto";

export type PushSubscriptionKeys = {
  endpoint: string;
  p256dh: string;
  authSecret: string;
};

export type PushPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  notificationId?: string;
};

export type PushSendResult =
  | { ok: true; status: number }
  | { ok: false; status: number; gone: boolean; error: string };

function base64UrlToBuffer(value: string) {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function bufferToBase64Url(value: Buffer) {
  return value.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function getVapidConfig() {
  const publicKey = (
    process.env.VAPID_PUBLIC_KEY ||
    process.env.VITE_VAPID_PUBLIC_KEY ||
    ""
  ).trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || "").trim();
  const subject = (process.env.VAPID_SUBJECT || "").trim();
  return {
    publicKey,
    privateKey,
    subject,
    configured: Boolean(publicKey && privateKey && subject),
  };
}

function hkdf(ikm: Buffer, salt: Buffer, info: Buffer, length: number) {
  const prk = createHmac("sha256", salt).update(ikm).digest();
  const blocks: Buffer[] = [];
  let previous = Buffer.alloc(0);
  let counter = 1;
  while (Buffer.concat(blocks).length < length) {
    previous = createHmac("sha256", prk)
      .update(Buffer.concat([previous, info, Buffer.from([counter])]))
      .digest();
    blocks.push(previous);
    counter += 1;
  }
  return Buffer.concat(blocks).subarray(0, length);
}

function encryptPayload(subscription: PushSubscriptionKeys, payload: PushPayload) {
  const userPublicKey = base64UrlToBuffer(subscription.p256dh);
  const authSecret = base64UrlToBuffer(subscription.authSecret);

  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const serverPublicKey = ecdh.getPublicKey();
  const sharedSecret = ecdh.computeSecret(userPublicKey);

  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "utf8"),
    userPublicKey,
    serverPublicKey,
  ]);
  const ikm = hkdf(sharedSecret, authSecret, keyInfo, 32);
  const salt = randomBytes(16);
  const cek = hkdf(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0", "utf8"), 16);
  const nonce = hkdf(ikm, salt, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12);

  // Delimitador de padding final (0x02) do aes128gcm.
  const plaintext = Buffer.concat([
    Buffer.from(JSON.stringify(payload), "utf8"),
    Buffer.from([0x02]),
  ]);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096, 0);
  return Buffer.concat([
    salt,
    recordSize,
    Buffer.from([serverPublicKey.length]),
    serverPublicKey,
    ciphertext,
  ]);
}

function vapidAuthorization(endpoint: string) {
  const { publicKey, privateKey, subject } = getVapidConfig();
  const publicBytes = base64UrlToBuffer(publicKey);
  const header = bufferToBase64Url(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bufferToBase64Url(
    Buffer.from(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: subject,
      }),
    ),
  );
  const signingInput = `${header}.${claims}`;
  const key = createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      d: bufferToBase64Url(base64UrlToBuffer(privateKey)),
      x: bufferToBase64Url(publicBytes.subarray(1, 33)),
      y: bufferToBase64Url(publicBytes.subarray(33, 65)),
    },
    format: "jwk",
  });
  const signature = cryptoSign("sha256", Buffer.from(signingInput), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${signingInput}.${bufferToBase64Url(signature)}, k=${publicKey}`;
}

export async function sendWebPush(
  subscription: PushSubscriptionKeys,
  payload: PushPayload,
): Promise<PushSendResult> {
  if (!isTrustedPushEndpoint(subscription.endpoint)) return { ok: false, status: 0, gone: false, error: "Provedor de push não permitido." };
  const config = getVapidConfig();
  if (!config.configured) {
    return { ok: false, status: 0, gone: false, error: "VAPID não configurado no servidor." };
  }
  try {
    const response = await fetch(subscription.endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: vapidAuthorization(subscription.endpoint),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: "normal",
        ...(payload.tag ? { Topic: payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) } : {}),
      },
      body: new Uint8Array(encryptPayload(subscription, payload)),
    });
    if (response.ok) return { ok: true, status: response.status };
    return {
      ok: false,
      status: response.status,
      // 404/410: assinatura morta (app desinstalado/permissão revogada).
      gone: response.status === 404 || response.status === 410,
      error: `Push recusado com status ${response.status}.`,
    };
  } catch (error: any) {
    return { ok: false, status: 0, gone: false, error: String(error?.message || error) };
  }
}

/**
 * Envia para todos os aparelhos ativos do usuário e desativa assinaturas
 * mortas. Retorna quantos receberam; sem VAPID configurado, retorna 0 sem
 * erro (a central interna continua funcionando).
 */
export async function sendPushToUser(input: {
  db: any;
  companyId: string;
  userId: string;
  payload: PushPayload;
}) {
  if (!getVapidConfig().configured) return { sent: 0, configured: false };
  const { data: subscriptions, error } = await input.db
    .from("marcia_push_subscription")
    .select("id,endpoint,p256dh,auth_secret")
    .eq("company_id", input.companyId)
    .eq("user_id", input.userId)
    .eq("active", true);
  if (error || !subscriptions?.length) return { sent: 0, configured: true };

  let sent = 0;
  for (const subscription of subscriptions) {
    const result = await sendWebPush(
      {
        endpoint: subscription.endpoint,
        p256dh: subscription.p256dh,
        authSecret: subscription.auth_secret,
      },
      input.payload,
    );
    if (result.ok) sent += 1;
    else if (result.gone) {
      await input.db
        .from("marcia_push_subscription")
        .update({ active: false })
        .eq("id", subscription.id);
    }
  }

  if (sent > 0) {
    // Registro lido pela tela de prontidão das integrações ("entrega
    // comprovada"). Falha aqui não invalida o envio.
    await input.db.from("marcia_sync_record").upsert(
      {
        company_id: input.companyId,
        provider: "push",
        resource_type: "notification",
        internal_id: input.userId,
        status: "synced",
        last_synced_at: new Date().toISOString(),
        metadata: { sent },
      },
      { onConflict: "company_id,provider,resource_type,internal_id" },
    );
  }
  return { sent, configured: true };
}
