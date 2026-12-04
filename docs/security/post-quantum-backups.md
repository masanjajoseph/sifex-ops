# Post-quantum protection for SIFEX backups and exports

This facility encrypts files controlled by SIFEX (database backups, audit exports and report archives). It **does not** change TCRA payload signing; that external API remains RSA-SHA1 until TCRA upgrades its protocol.

## Cryptographic design

Every `.sifex-pqc` envelope uses:

- **ML-KEM-768** (FIPS 203) and **X25519** together to derive the AES content key. Both recipient private keys are required to recover the file.
- **HKDF-SHA-256** to combine the two shared secrets.
- **AES-256-GCM** for authenticated file encryption.
- **ML-DSA-65** (FIPS 204) to sign the complete envelope before recovery.

The envelope contains public material, ciphertext and key IDs only. It never contains any private key or plaintext.

## One-time key setup

Run on the recovery/key-management host, not in the application repository:

```bash
umask 077
npx tsx scripts/pqc-backup.ts keygen /secure/sifex-pqc-backup/2026-01
```

Keep the generated `*-secret.bin` and `*-private.pem` files in an offline vault or HSM-backed secret store. Copy **only** these public files to the server that creates backups:

- `ml-kem-768-public.bin`
- `x25519-public.pem`

The backup producer also needs the ML-DSA signing secret in its approved secret store. The recovery host needs the ML-DSA public key to verify a backup before decrypting it.

## Environment variables

On the backup/export producer:

```dotenv
PQC_BACKUP_MLKEM_PUBLIC_KEY_PATH=/secure/sifex-pqc-backup/2026-01/ml-kem-768-public.bin
PQC_BACKUP_X25519_PUBLIC_KEY_PATH=/secure/sifex-pqc-backup/2026-01/x25519-public.pem
PQC_BACKUP_MLDSA_SIGNING_KEY_PATH=/secure/sifex-pqc-backup/2026-01/ml-dsa-65-secret.bin
PQC_BACKUP_RECIPIENT_KEY_ID=sifex-backup-2026-01
PQC_BACKUP_SIGNING_KEY_ID=sifex-export-signer-2026-01
```

On the recovery host, add:

```dotenv
PQC_BACKUP_MLKEM_SECRET_KEY_PATH=/secure/sifex-pqc-backup/2026-01/ml-kem-768-secret.bin
PQC_BACKUP_X25519_PRIVATE_KEY_PATH=/secure/sifex-pqc-backup/2026-01/x25519-private.pem
PQC_BACKUP_MLDSA_VERIFYING_KEY_PATH=/secure/sifex-pqc-backup/2026-01/ml-dsa-65-public.bin
```

## Encrypt and recover

```bash
# Example PostgreSQL backup. Do not stream through shell history or shared temp paths.
pg_dump "$DATABASE_URL" --format=custom --file /secure/staging/sifex.dump
npx tsx scripts/pqc-backup.ts encrypt /secure/staging/sifex.dump /secure/backups/sifex-$(date +%F).dump.sifex-pqc
shred -u /secure/staging/sifex.dump

# Recovery verifies ML-DSA first, then requires both ML-KEM and X25519 private keys.
npx tsx scripts/pqc-backup.ts decrypt /secure/backups/sifex-2026-01-01.dump.sifex-pqc /secure/restore/sifex.dump
```

## Rotation and recovery drills

1. Create a new key directory and assign new `*_KEY_ID` values.
2. Preserve old private keys until every backup encrypted under them expires.
3. Perform and document a quarterly decrypt-and-restore drill on an isolated database.
4. Never commit `.bin`, `.pem`, `.sifex-pqc`, `.dump`, or `.env` files.
