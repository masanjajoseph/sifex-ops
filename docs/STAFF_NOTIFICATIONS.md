# Staff requests and alerts

Every active staff account can submit leave, loan, salary advance, petty cash and other payment requests. The requester comes from the authenticated account. Submitting or signing requires completed MFA, a stored signature and the staff member's signing PIN. The customer portal does not grant staff access.

| Stage | Who receives the alert | Where the link opens |
| --- | --- | --- |
| New leave | Selected supervisor with `hr.supervise` | HR |
| Recommended leave | Independent reviewer with `hr.leave` | HR |
| New financial request | `finance.review` | Staff Payments |
| Reviewed | `finance.authorize` | Staff Payments |
| Authorized | `finance.sign` | Staff Payments |
| Countersigned | `finance.pay` | Staff Payments |
| Paid, declined or completed | Applicant | Staff Portal |

The server checks the stage, owner and current grants again on every action. A requester cannot approve their own request. A supervisor cannot give the final HR decision on leave they recommended. The executive cannot countersign or disburse a payment they authorized.

Each change archives earlier alerts for that request. The next alert and request are saved in one transaction. If no eligible reviewer exists, the request stays in the corresponding queue. Assign an eligible reviewer and have them open the queue. Alerts are created at transition time.

## Changes to permissions

The database archives review alerts when the last matching grant is removed. The check runs at commit so replacing a role in one transaction preserves valid alerts. Applicants retain their personal notices. An open request rechecks access on focus, on reconnect and every 30 seconds while visible. Loss of access closes the form and cancels PIN entry. The API checks permissions again before signing. Rejection requires the stage shown to the reviewer.

## Deployment

1. Install locked dependencies. Apply the office forms, request notifications and staff alert access migrations using the project's migration process. Run `npx prisma generate` and restart Next.js.
2. Assign leave supervisors the Leave supervisor role. Check the remaining grants in the table. No application permission needs to be added to staff.
3. For device push, generate one VAPID pair per environment using `npx web-push generate-vapid-keys`. Store `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (an operator mailto address) in the server environment. Keep the private key out of source control. Use the same pair across replicas.
4. Serve the app over HTTPS or localhost, allowing the root service worker. In development set `NEXT_PUBLIC_ENABLE_PWA=true`. Hosted previews that block service workers support the inbox only.
5. On each device, sign in, open the bell, select **Enable push notifications** and allow browser notifications. On iOS open the installed Home Screen app. Sign-out removes the browser subscription. The bell works without push permission.

Push delivery is best effort after the transaction commits. The service worker checks the signed-in inbox before showing an alert. Expired sessions or an unavailable network may prevent a device alert. Check the in-app inbox after signing in. The notification contains no salary, reason, medical information, PIN or signature.
