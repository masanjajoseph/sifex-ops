import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";

/**
 * SIFEX backup/export envelope format.
 *
 * The content key is derived from both ML-KEM-768 and X25519 secrets, then
 * used with AES-256-GCM. Recovery requires both recipient private keys. The
 * envelope is signed with ML-DSA-65, so a copied or altered export fails
 * verification before it is decrypted.
 *
 * This protects SIFEX-controlled files only. It does not replace the TCRA
 * gateway's RSA-SHA1 signature, which is an external protocol requirement.
 */
export const PQC_BACKUP_FORMAT = "sifex-pqc-backup/v1";
const AES_ALGORITHM = "aes-256-gcm";
const HKDF_INFO = Buffer.from("SIFEX PQC backup/export content key v1", "utf8");

export interface PqcBackupEncryptionConfig {
  /** ML-KEM-768 recipient public key, raw binary file. */
  kemPublicKeyPath: string;
  /** X25519 recipient public key, PEM/SPKI file. */
  x25519PublicKeyPath: string;
  /** ML-DSA-65 signing secret key, raw binary file. */
  signingSecretKeyPath: string;
  recipientKeyId: string;
  signingKeyId: string;
}

export interface PqcBackupDecryptionConfig {
  /** ML-KEM-768 recipient secret key, raw binary file. */
  kemSecretKeyPath: string;
  /** X25519 recipient private key, PEM/PKCS8 file. */
  x25519PrivateKeyPath: string;
  /** ML-DSA-65 signing public key, raw binary file. */
  signingPublicKeyPath: string;
}

export interface PqcBackupEnvelope {
  format: typeof PQC_BACKUP_FORMAT;
  createdAt: string;
  recipientKeyId: string;
  signingKeyId: string;
  algorithms: {
    kem: "ML-KEM-768";
    classicKem: "X25519";
    content: "AES-256-GCM";
    signature: "ML-DSA-65";
    kdf: "HKDF-SHA-256";
  };
  salt: string;
  kemCiphertext: string;
  ephemeralX25519PublicKey: string;
  iv: string;
  authTag: string;
  ciphertext: string;
  signature: string;
}

type UnsignedEnvelope = Omit<PqcBackupEnvelope, "signature">;

function bytes(value: string): Buffer {
  return Buffer.from(value, "base64");
}

function base64(value: Uint8Array): string {
  return Buffer.from(value).toString("base64");
}

function canonicalUnsignedEnvelope(envelope: UnsignedEnvelope): Buffer {
  // Explicit property order makes signatures stable across JSON parsers.
  return Buffer.from(
    JSON.stringify({
      format: envelope.format,
      createdAt: envelope.createdAt,
      recipientKeyId: envelope.recipientKeyId,
      signingKeyId: envelope.signingKeyId,
      algorithms: envelope.algorithms,
      salt: envelope.salt,
      kemCiphertext: envelope.kemCiphertext,
      ephemeralX25519PublicKey: envelope.ephemeralX25519PublicKey,
      iv: envelope.iv,
      authTag: envelope.authTag,
      ciphertext: envelope.ciphertext,
    }),
    "utf8",
  );
}

function deriveContentKey(pqSecret: Uint8Array, classicSecret: Uint8Array, salt: Uint8Array): Buffer {
  return Buffer.from(hkdfSync("sha256", Buffer.concat([Buffer.from(pqSecret), Buffer.from(classicSecret)]), salt, HKDF_INFO, 32));
}

function encryptionAad(envelope: UnsignedEnvelope): Buffer {
  // Bind content encryption to recipients and cryptographic parameters before
  // signing. Ciphertext/authTag/signature are deliberately excluded here.
  return Buffer.from(
    JSON.stringify({
      format: envelope.format,
      createdAt: envelope.createdAt,
      recipientKeyId: envelope.recipientKeyId,
      signingKeyId: envelope.signingKeyId,
      algorithms: envelope.algorithms,
      salt: envelope.salt,
      kemCiphertext: envelope.kemCiphertext,
      ephemeralX25519PublicKey: envelope.ephemeralX25519PublicKey,
      iv: envelope.iv,
    }),
    "utf8",
  );
}

function assertEnvelope(value: unknown): asserts value is PqcBackupEnvelope {
  const envelope = value as Partial<PqcBackupEnvelope>;
  if (
    !envelope ||
    envelope.format !== PQC_BACKUP_FORMAT ||
    !envelope.algorithms ||
    envelope.algorithms.kem !== "ML-KEM-768" ||
    envelope.algorithms.classicKem !== "X25519" ||
    envelope.algorithms.content !== "AES-256-GCM" ||
    envelope.algorithms.signature !== "ML-DSA-65" ||
    typeof envelope.signature !== "string"
  ) {
    throw new Error("Invalid or unsupported SIFEX PQC backup envelope");
  }
}

export async function encryptPqcBackup(
  plaintext: Uint8Array,
  config: PqcBackupEncryptionConfig,
): Promise<PqcBackupEnvelope> {
  const [kemPublicKey, signingSecretKey, x25519PublicKeyPem] = await Promise.all([
    readFile(config.kemPublicKeyPath),
    readFile(config.signingSecretKeyPath),
    readFile(config.x25519PublicKeyPath, "utf8"),
  ]);

  const { cipherText: kemCiphertext, sharedSecret: pqSecret } = ml_kem768.encapsulate(kemPublicKey);
  const recipientX25519PublicKey = createPublicKey(x25519PublicKeyPem);
  const ephemeral = generateKeyPairSync("x25519");
  const classicSecret = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipientX25519PublicKey });
  const salt = randomBytes(32);
  const iv = randomBytes(12);
  const createdAt = new Date().toISOString();
  const ephemeralPublicKey = ephemeral.publicKey.export({ type: "spki", format: "der" });

  const unsigned: UnsignedEnvelope = {
    format: PQC_BACKUP_FORMAT,
    createdAt,
    recipientKeyId: config.recipientKeyId,
    signingKeyId: config.signingKeyId,
    algorithms: {
      kem: "ML-KEM-768",
      classicKem: "X25519",
      content: "AES-256-GCM",
      signature: "ML-DSA-65",
      kdf: "HKDF-SHA-256",
    },
    salt: base64(salt),
    kemCiphertext: base64(kemCiphertext),
    ephemeralX25519PublicKey: base64(ephemeralPublicKey),
    iv: base64(iv),
    authTag: "",
    ciphertext: "",
  };

  const contentKey = deriveContentKey(pqSecret, classicSecret, salt);
  const cipher = createCipheriv(AES_ALGORITHM, contentKey, iv);
  cipher.setAAD(encryptionAad(unsigned));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  unsigned.authTag = base64(cipher.getAuthTag());
  unsigned.ciphertext = base64(ciphertext);

  const signature = ml_dsa65.sign(canonicalUnsignedEnvelope(unsigned), signingSecretKey);
  return { ...unsigned, signature: base64(signature) };
}

export async function decryptPqcBackup(
  envelopeValue: unknown,
  config: PqcBackupDecryptionConfig,
): Promise<Buffer> {
  assertEnvelope(envelopeValue);
  const envelope = envelopeValue;
  const unsigned: UnsignedEnvelope = {
    format: envelope.format,
    createdAt: envelope.createdAt,
    recipientKeyId: envelope.recipientKeyId,
    signingKeyId: envelope.signingKeyId,
    algorithms: envelope.algorithms,
    salt: envelope.salt,
    kemCiphertext: envelope.kemCiphertext,
    ephemeralX25519PublicKey: envelope.ephemeralX25519PublicKey,
    iv: envelope.iv,
    authTag: envelope.authTag,
    ciphertext: envelope.ciphertext,
  };
  const [kemSecretKey, signingPublicKey, x25519PrivateKeyPem] = await Promise.all([
    readFile(config.kemSecretKeyPath),
    readFile(config.signingPublicKeyPath),
    readFile(config.x25519PrivateKeyPath, "utf8"),
  ]);

  const signedBytes = canonicalUnsignedEnvelope(unsigned);
  if (!ml_dsa65.verify(bytes(envelope.signature), signedBytes, signingPublicKey)) {
    throw new Error("PQC backup signature verification failed");
  }

  const pqSecret = ml_kem768.decapsulate(bytes(envelope.kemCiphertext), kemSecretKey);
  const recipientX25519PrivateKey = createPrivateKey(x25519PrivateKeyPem);
  const ephemeralPublicKey = createPublicKey({
    key: bytes(envelope.ephemeralX25519PublicKey),
    format: "der",
    type: "spki",
  });
  const classicSecret = diffieHellman({ privateKey: recipientX25519PrivateKey, publicKey: ephemeralPublicKey });
  const contentKey = deriveContentKey(pqSecret, classicSecret, bytes(envelope.salt));
  const decipher = createDecipheriv(AES_ALGORITHM, contentKey, bytes(envelope.iv));
  decipher.setAAD(encryptionAad(unsigned));
  decipher.setAuthTag(bytes(envelope.authTag));
  return Buffer.concat([decipher.update(bytes(envelope.ciphertext)), decipher.final()]);
}

export async function encryptBackupFile(
  inputPath: string,
  outputPath: string,
  config: PqcBackupEncryptionConfig,
): Promise<void> {
  const envelope = await encryptPqcBackup(await readFile(inputPath), config);
  await writeAtomically(outputPath, `${JSON.stringify(envelope)}\n`, 0o600);
}

export async function decryptBackupFile(
  inputPath: string,
  outputPath: string,
  config: PqcBackupDecryptionConfig,
): Promise<void> {
  const envelope = JSON.parse(await readFile(inputPath, "utf8"));
  const plaintext = await decryptPqcBackup(envelope, config);
  await writeAtomically(outputPath, plaintext, 0o600);
}

export interface GeneratedPqcBackupKeys {
  kemPublicKeyPath: string;
  kemSecretKeyPath: string;
  x25519PublicKeyPath: string;
  x25519PrivateKeyPath: string;
  signingPublicKeyPath: string;
  signingSecretKeyPath: string;
}

/** Generate recipient/envelope-signing keys into a restricted directory. */
export async function generatePqcBackupKeys(directory: string): Promise<GeneratedPqcBackupKeys> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const kem = ml_kem768.keygen();
  const signing = ml_dsa65.keygen();
  const x25519 = generateKeyPairSync("x25519");
  const paths: GeneratedPqcBackupKeys = {
    kemPublicKeyPath: `${directory}/ml-kem-768-public.bin`,
    kemSecretKeyPath: `${directory}/ml-kem-768-secret.bin`,
    x25519PublicKeyPath: `${directory}/x25519-public.pem`,
    x25519PrivateKeyPath: `${directory}/x25519-private.pem`,
    signingPublicKeyPath: `${directory}/ml-dsa-65-public.bin`,
    signingSecretKeyPath: `${directory}/ml-dsa-65-secret.bin`,
  };
  await Promise.all([
    writeFile(paths.kemPublicKeyPath, kem.publicKey, { mode: 0o644 }),
    writeFile(paths.kemSecretKeyPath, kem.secretKey, { mode: 0o600 }),
    writeFile(paths.signingPublicKeyPath, signing.publicKey, { mode: 0o644 }),
    writeFile(paths.signingSecretKeyPath, signing.secretKey, { mode: 0o600 }),
    writeFile(paths.x25519PublicKeyPath, x25519.publicKey.export({ type: "spki", format: "pem" }), { mode: 0o644 }),
    writeFile(paths.x25519PrivateKeyPath, x25519.privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 }),
  ]);
  return paths;
}

async function writeAtomically(path: string, contents: string | Uint8Array, mode: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tempPath = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(tempPath, contents, { mode });
  await rename(tempPath, path);
}

/** Constant-time helper useful to callers comparing externally supplied IDs. */
export function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && timingSafeEqual(left, right);
}
