# Staff access

Deploy the Prisma migration `202612180001_staff_mfa` before updating both services. Run `npx prisma generate` during the Next.js build. Use the same PostgreSQL database and SIFEX_JWT_SECRET in both services. Set a separate stable SIFEX_MFA_SECRET in both secret stores before enrolling staff. Generate at least 32 random bytes and encode them as hex. Never expose this key to the browser. Without it the encryption key depends on the JWT secret, so JWT rotation would invalidate existing factors.

Use HTTPS and synchronize both server clocks. Rate-limit password attempts at the edge for the MFA setup, credentials callback and Spring login endpoints. Existing staff sessions without an MFA claim must sign in again. Customer portal authentication is separate.

Staff initially sign in through Next.js. After password verification, scan the QR code in an authenticator and enter a six-digit code within ten minutes. A new setup request replaces an unfinished setup. The first person with the password can enroll the device, so distribute initial credentials securely. An enrolled account only receives a code prompt. Direct Spring login requires email, password and code after enrollment. Both services share replay protection and block verification for five minutes after five failed codes.

For a lost device, disable the account and verify identity independently. Revoke existing sessions and tokens or wait for their maximum lifetime to expire before reactivating. Rotate the password and have an authorized database administrator remove only that account's staff_mfa record. Supervise re-enrollment. There is no self-service recovery code.

Role changes take effect on the next online request. Offline snapshots cannot receive revocations until the device reconnects. Sign out before handing a device to another person. Recheck account and role changes on shared devices before enabling offline use.
