# 010 Accounts and sign-in by email — Requirements

Status: Approved
Owner: adaxi
Last updated: 2026-12-12

## Summary
Replace the shared secrets of 007 R2 with personal accounts. People sign up and sign in by
entering their email address and clicking a link sent to it, so there's nothing to
remember or hand over. Each device belongs to one account. Accounts have a role,
admin or user: users manage their own devices, and admins manage every account and device.
The service is already deployed, so the change must carry over the existing devices
and their history.

## Assumptions & dependencies
- The service can send email through a transactional email provider. The provider and its
  credentials are configured by the owner (007 R1.2).
- Device pairing, removal and settings stay as specified in 007 R3–R6. This feature
  changes **who** may do them.
- The device and its protocol are unchanged: a device authenticates with its token
  (005 R4.2), never with an account.

## Requirements

### R1 — Sign in with a link sent by email
**User story:** As the owner or recipient, I want to sign in by typing my email and
clicking a link, so that I don't have to keep or share a secret.

**Acceptance criteria**
1. The sign-in page SHALL ask only for an email address.
2. WHEN someone submits an email address, the service SHALL send a sign-in link to that address and show a page saying a link was sent if the address can be used.
3. The page shown after submitting SHALL be the same whether or not an account exists for that address, so the form can't be used to find out who has an account.
4. A sign-in link SHALL work once, and SHALL expire 15 minutes after it was sent.
5. WHEN someone requests a new link, the links sent earlier to that address SHALL stop working.
6. IF a link is used, expired or unknown, THEN the service SHALL say so and offer to send a new one.
7. WHEN a valid link is opened, the browser that opened it SHALL be signed in, whichever browser requested the link.
8. A signed-in browser SHALL stay signed in for at least 30 days (as 007 R2.6 did).
9. A signed-in user SHALL be able to sign out, which ends that browser's session only.
10. IF the email can't be sent, THEN the service SHALL tell the person to try again later and log the error.
11. Email addresses SHALL be compared without regard to upper and lower case, and leading and trailing spaces SHALL be ignored.
12. Before sending a sign-in link, the service SHALL require the person to pass a check that they're human. IF the check is missing or fails, THEN the service SHALL send nothing and show the form again with a message.
13. IF the human check can't be completed because the service providing it is unreachable, THEN the service SHALL send nothing and tell the person to try again later.

### R2 — Create an account
**User story:** As the recipient, I want an account to be created from my email address
alone, so that getting in the first time is the same as every time after.

**Acceptance criteria**
1. WHEN a sign-in link is opened for an address that has no account yet, the service SHALL create a **user** account for it.
2. WHEN an account is created, the service SHALL ask for a display name, which SHALL be used to attribute changes (007 R4.6) and SHALL be editable later.
3. Each email address SHALL belong to at most one account.
4. Anyone with an email address SHALL be able to create an account (Q1).

### R3 — Roles
**User story:** As the owner, I want two simple roles, so that I can manage everything
while other people only see their own devices.

**Acceptance criteria**
1. Every account SHALL have exactly one role: **admin** or **user**.
2. The owner SHALL be able to name one or more admin email addresses through configuration. WHEN an account is created for such an address, it SHALL be an admin.
3. The service SHALL always have at least one admin: IF an action would remove or demote the last admin, THEN the service SHALL refuse it with a message.
4. WHEN an account's role changes, the new rights SHALL apply to that account's open sessions at their next request.

### R4 — Devices belong to an account
**User story:** As a user, I want the devices I add to be mine, so that only I (and the
admins) can see and change them.

**Acceptance criteria**
1. Every linked device SHALL belong to exactly one account, its **owner**. It may also be shared with other accounts, its **members** (R9).
2. WHEN a signed-in user links a device with its pairing code (007 R3.4), the device SHALL belong to that user's account.
3. A user SHALL see and manage only the devices they own or are a member of: list them, rename them, change their settings, see their status, send commands and choose firmware versions (007 R4–R6). Only the owner SHALL unlink or remove a device (007 R3.6, R3.7) and choose who it's shared with (R9).
4. IF a user opens the page of a device they neither own nor are a member of, THEN the service SHALL answer as if the device didn't exist.
5. The service SHALL record which account made each change, and keep showing the display name the change was made under.

### R5 — Remove my account
**User story:** As a user, I want to remove my account, so that my data doesn't stay
behind when I stop using the service.

**Acceptance criteria**
1. A user SHALL be able to remove their own account after confirming it. The confirmation SHALL say how many devices will be removed with it, and name the members who will lose access to them.
2. WHEN an account is removed, the service SHALL remove each device it owns as in 007 R3.7, take it off the devices it is a member of, end all of the account's sessions, and invalidate its unused sign-in links.
3. Changes the account made on other accounts' devices SHALL stay in those devices' history under the display name they were made with.
4. An admin SHALL NOT be able to remove their own account. They can remove it once another admin has made them a user.

### R6 — Admin: accounts
**User story:** As an admin, I want to see and manage every account, so that I can help
people and clean up.

**Acceptance criteria**
1. An admin SHALL see a list of all accounts with their email, display name, role, number of devices owned and shared with them, creation date and last sign-in.
2. An admin SHALL be able to open an account and see the devices it owns and the devices it is a member of.
3. An admin SHALL be able to change another account's role between admin and user (subject to R3.3).
4. An admin SHALL be able to remove another account and its devices after confirming it, with the same effects as R5.2.
5. An admin SHALL be able to do everything an owner can do (R4.3, R9) on any device.

### R7 — Admin: device ownership
**User story:** As an admin, I want to move a device from one account to another, so that I
can set a device up myself and then give it to the person who'll live with it.

**Acceptance criteria**
1. An admin SHALL see a list of all devices with each one's owner and members.
2. An admin SHALL be able to make any account the owner of a device, their own included. IF the new owner was a member, THEN they SHALL stop being one; the other members SHALL keep their access.
3. WHEN a device moves to another account, its configuration, history, status and connection SHALL stay as they are. Only who owns it changes.
4. The device's history SHALL record who moved it, from which account, to which account, and when.

### R8 — Moving from shared secrets
**User story:** As the owner, I want the deployed service to switch to accounts without
losing anything, so that the devices already on walls carry on unaffected.

**Acceptance criteria**
1. WHEN the service starts against a database made before this feature, it SHALL migrate the schema automatically (007 R1.4), with no manual steps.
2. Devices that existed before the migration SHALL belong to the first admin account created after it.
3. Paired devices SHALL stay connected and keep their configuration, history, status and logs. No device SHALL need to pair again.
4. Changes recorded before the migration SHALL keep showing the display name they were made under.
5. After the migration, the admin secret and device secrets SHALL no longer sign anyone in. Sessions signed in with them SHALL end.
6. Devices that existed before the migration SHALL have no members.

### R9 — Share a device
**User story:** As the owner of a device, I want to share it with the people I live with,
so that each of us can change what it shows from our own account.

**Acceptance criteria**
1. The owner of a device SHALL be able to share it by entering an email address.
2. WHEN a device is shared with an address that has no account yet, the share SHALL take effect when an account is created for that address (R2.1).
3. The service SHALL NOT send an email when a device is shared. The page SHALL tell the owner that the person sees the device once they sign in with that address.
4. A member SHALL be able to do everything with the device that its owner can, except unlinking and removing it and choosing who it's shared with (R4.3).
5. The owner SHALL see the device's members, by display name and the address they shared with, and pending shares by address, and SHALL be able to stop sharing with any of them. The member SHALL lose access at their next request.
6. A member SHALL be able to leave a device, after confirming it.
7. IF the owner shares a device with their own address or with an existing member, THEN the service SHALL say so and change nothing.
8. The device's history SHALL record who shared it or stopped sharing it, with whom, and when.

### R10 — Monthly email budget
**User story:** As the owner, I want the service to stop sending sign-in emails before the
email provider's free monthly allowance runs out, so that sign-in never costs money.

**Acceptance criteria**
1. The service SHALL count the sign-in emails it hands to the email provider in each calendar month (UTC), whether or not sending succeeds.
2. The owner SHALL be able to set the monthly cap through configuration. It SHALL default to 200.
3. WHEN the count reaches the cap, the service SHALL send no more sign-in emails until the next month begins. The sign-in page SHALL say that signing in by email is paused and give the date it works again.
4. WHILE sending is paused, browsers already signed in SHALL stay signed in, and everything except sending sign-in links SHALL work as usual.
5. The count SHALL survive restarts of the service.
6. An admin SHALL see this month's count and the cap.

## Non-functional requirements
- **NFR1 (security):** Sign-in links SHALL carry a random token of at least 128 bits, and the service SHALL store only a hash of it.
- **NFR2 (security):** The service SHALL limit sign-in link requests to 5 per address per hour and 20 per IP address per hour.
- **NFR3 (security):** Opening a sign-in link SHALL NOT sign the browser in just because a mail scanner or link preview fetched the address. Signing in needs a deliberate action on the page.
- **NFR4 (privacy):** Email addresses SHALL be visible only to the account itself, to admins, and to the owner of a device shared with it (the address the owner typed), and SHALL NOT appear in logs except in errors about sending email.
- **NFR5 (delivery):** The sign-in email SHALL be plain and short, from a configured sender address, with the link and how long it stays valid.

## Out of scope
- Passwords, passkeys and sign-in through other providers (Google, GitHub, …).
- Changing the email address of an account (an admin can move the devices to a new account instead).
- Shares with other permissions than full management (e.g. view-only members).
- Invitations, teams, and roles other than admin and user.
- Email notifications other than the sign-in link, including emails telling someone a device was shared with them.

## Open questions
- [x] **Q1 — Who may create an account?** → Anyone with an email address (owner, 2026-12-12). Accepted risk: strangers can create accounts and pair devices that use the owner's data quotas; admins can remove such accounts (R6.4).
- [x] **Q2 — Device emulator (009 R4.1):** → stays admin-only (owner, 2026-12-12).
- [x] **Q3 — Sharing a device:** → shareable (owner, 2026-12-12): one owner plus members with full management except unlink, remove and sharing (R9).

## Changelog
- 2026-12-12 — Draft created at the owner's request: magic-link accounts replace 007 R2.
- 2026-12-12 — Q1 answered by the owner: anyone with an email address may create an account (R2.4).
- 2026-12-12 — Q2 answered by the owner: the emulator stays admin-only.
- 2026-12-12 — Q3 answered by the owner: devices can be shared. R9 added; R4.1, R4.3, R4.4, R5.1, R5.2, R6.1, R6.2, R6.5, R7.1–R7.3 and NFR4 adjusted, R8.6 added, for owners and members.
- 2026-12-12 — Approved by the owner.
- 2026-12-12 — R1.12, R1.13 (human check before sending a sign-in link) added at the owner's request.
- 2026-12-12 — R10 (monthly email budget, default cap 200) added at the owner's request: the email provider's free plan allows 300 emails a month.
