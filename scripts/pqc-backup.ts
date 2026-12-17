/**
 * Encrypt/decrypt SIFEX-controlled backups and exports with hybrid PQC.
 *
 * Usage:
 *   npx tsx scripts/pqc-backup.ts keygen /secure/sifex-pqc-backup
 *   npx tsx scripts/pqc-backup.ts encrypt input.sql output.sifex-pqc
 *   npx tsx scripts/pqc-backup.ts decrypt output.sifex-pqc restored.sql
 *
 * All encrypt/decrypt key paths and IDs are read from PQC_BACKUP_* variables;
 * see docs/security/post-quantum-backups.md. Never place private keys in git.
 */
import {
  decryptBackupFile,
  encryptBackupFile,
  generatePqcBackupKeys,
  type PqcBackupDecryptionConfig,
  type PqcBackupEncryptionConfig,
} from "../lib/security/pqc-backup";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function encryptionConfig(): PqcBackupEncryptionConfig {
  return {
    kemPublicKeyPath: required("PQC_BACKUP_MLKEM_PUBLIC_KEY_PATH"),
    x25519PublicKeyPath: required("PQC_BACKUP_X25519_PUBLIC_KEY_PATH"),
    signingSecretKeyPath: required("PQC_BACKUP_MLDSA_SIGNING_KEY_PATH"),
    recipientKeyId: required("PQC_BACKUP_RECIPIENT_KEY_ID"),
    signingKeyId: required("PQC_BACKUP_SIGNING_KEY_ID"),
  };
}

function decryptionConfig(): PqcBackupDecryptionConfig {
  return {
    kemSecretKeyPath: required("PQC_BACKUP_MLKEM_SECRET_KEY_PATH"),
    x25519PrivateKeyPath: required("PQC_BACKUP_X25519_PRIVATE_KEY_PATH"),
    signingPublicKeyPath: required("PQC_BACKUP_MLDSA_VERIFYING_KEY_PATH"),
  };
}

async function main() {
  const [command, input, output] = process.argv.slice(2);
  if (command === "keygen") {
    if (!input) throw new Error("Usage: pqc-backup.ts keygen <secure-key-directory>");
    const paths = await generatePqcBackupKeys(input);
    // Paths only: never print private key material.
    console.log(JSON.stringify(paths, null, 2));
    return;
  }
  if (command === "encrypt") {
    if (!input || !output) throw new Error("Usage: pqc-backup.ts encrypt <input> <output>");
    await encryptBackupFile(input, output, encryptionConfig());
    console.log(`Encrypted backup/export written to ${output}`);
    return;
  }
  if (command === "decrypt") {
    if (!input || !output) throw new Error("Usage: pqc-backup.ts decrypt <input> <output>");
    await decryptBackupFile(input, output, decryptionConfig());
    console.log(`Verified and decrypted file written to ${output}`);
    return;
  }
  throw new Error("Usage: pqc-backup.ts <keygen|encrypt|decrypt> ...");
}

main().catch((error) => {
  console.error(`[pqc-backup] ${(error as Error).message}`);
  process.exit(1);
});
