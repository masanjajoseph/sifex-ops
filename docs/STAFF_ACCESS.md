# Staff access

Apply migrations through `202612230001_staff_sessions` before deploying Spring and Next.js together. Previous staff cookies and API tokens lack a registered session and require a new login. Run `npx prisma generate` during the Next.js build. Use the same PostgreSQL database and SIFEX_JWT_SECRET in both services. Set a separate stable SIFEX_MFA_SECRET in both secret stores before enrolling staff. Generate at least 32 random bytes and encode them as hex. Never expose this key to the browser. Without it the encryption key depends on the JWT secret, so JWT rotation would invalidate existing factors.

Use HTTPS and synchronize both server clocks. Rate-limit password attempts at the edge for the MFA setup, credentials callback and Spring login endpoints. Existing staff sessions without an MFA claim must sign in again. Customer portal authentication is separate.

Staff initially sign in through Next.js. After password verification, scan the QR code in an authenticator and enter a six-digit code within ten minutes. A new setup request replaces an unfinished setup. The first person with the password can enroll the device, so distribute initial credentials securely. An enrolled account only receives a code prompt. Direct Spring login requires email, password and code after enrollment. Both services share replay protection and block verification for five minutes after five failed codes.

Under **Profile → Active sessions**, check browser, sign-in time and expiry. Sign out one other session or all others. Spring validates the session on every authenticated request. The absolute limit is eight hours. A password change or account status change ends all sessions. Device names are descriptive browser hints only.

Under **Profile → Recovery codes**, enter your password and a fresh authenticator code. Save the eight single-use codes away from the phone. They are shown once. Replacing the set invalidates every previous code.

If the phone is lost, enter your password and choose **Use a recovery code**. This ends other sessions. Within ten minutes of sign-in, open **Profile → Authenticator app**, confirm your password, scan the new QR and confirm with the new app. The old authenticator remains active until confirmation. Confirmation invalidates remaining codes and other sessions. Generate a fresh set. If the recovery window expires, sign in with another unused code.

Without an authenticator or recovery codes, disable the account and verify identity independently. Rotate the password and have an authorized database administrator remove only that account's staff_mfa record. The associated sessions and recovery codes are deleted automatically. Supervise re-enrollment.

Role changes take effect on the next online request. Offline snapshots cannot receive revocations until the device reconnects. Sign out before handing a device to another person. Recheck account and role changes on shared devices before enabling offline use.

## Drivers and operations

Apply migration `202612180002_driver` to the shared database. Link a staff account to an active rider in Delivery → Manage Riders and assign the RIDER role. The two actions are separate. Drivers use the staff login with MFA at `/driver`. Customer sign-in remains at `/customer/login`.

- `driver.view` lists active tasks assigned to the signed-in rider. `driver.update` also allows the next step in the sequence ASSIGNED → STARTED → ARRIVED → DELIVERED. The last step requires a recipient name. The portal records each change in the audit log. It does not finalize billing or capture proof-of-delivery signatures.
- Check existing role assignments during deployment. Permissions are additive. Remove broad delivery or administrator grants from driver-only accounts. The migration adds the two driver grants to RIDER without removing existing grants.
- Grant `queues`, `documents`, `sla` and `escalations` access explicitly using the corresponding `.view` and `.update` codes. These apply across the respective module. The generic batch endpoint is restricted to administrators.
- The hosted chat preview disallows service worker installation. Test installation on a supported HTTPS origin or localhost with NEXT_PUBLIC_ENABLE_PWA=true. Driver actions require connectivity.

## Customer OTP and staff password reset

Customer OTP requests (including resend) and staff password reset acknowledge valid input before looking up the account. Next.js runs delivery with `after()`. Deploy on a runtime that supports post-response work and monitor the mail/SMS provider for delivery failures. A successful HTTP response confirms receipt of the request only.

The request limit is five per submitted identifier per flow and twenty per source IP across both flows in ten minutes. Configure the trusted reverse proxy to replace incoming forwarding headers with the actual client address. Set UPSTASH_REDIS_URL and UPSTASH_REDIS_TOKEN for shared limits across replicas. Without Redis or during an outage, counters are local to each process and reset on restart.
