# Manila Deployment Outline for IT

Written October 10, 2026 for the company's IT person, kept in the repository so it moves with the project. Update it when the install plan changes (Plan 7).

## Where things stand

Nothing is needed from IT yet. This page shows what the install will involve, so you can ask questions or ask for changes early.

Manila is a digital filing cabinet for vendor invoices, built for Example Medical Supplies. Open bills wait in one folder. Paid bills are filed by vendor and year, with the receipt on top. QuickBooks Desktop stays the accounting record.

- **Built and tested:** version 0.5.0. It covers phone screens and a camera scan (photos of paper become one PDF), adding documents, automatic reading of invoices, bundling invoices with receipts and credit memos, editing details, folders, the Trash, an audit trail, users with three roles, a sign-in slowdown, and the Inbox tray (the shared mailbox inside Manila).
- **Still to build:** search and closing a year, the card list, and then the Windows install, backups and hardening.
- **Target go-live:** January 1, 2027, after a December trial next to the paper process.
- **No passwords or access are needed now.** They will be asked for when each step comes up.

## What you will be asked to do

1. Confirm the server (see below) and give the project's installer access to it.
2. Install Node.js 22.18 or later, PostgreSQL 16 and Tailscale.
3. Install Manila, apply its database migrations and set up its settings file.
4. Run Manila as a Windows service, behind HTTPS, with the firewall locked down.
5. Create the first Admin account.
6. Set up the nightly backups and the encrypted copy to the off-site backup service.
7. Take part in one full restore test on a spare machine.
8. Help with go-live: clear test data, create the 2027 drawer, and sit in on the December trial.

Step-by-step guides for 2 to 7 will be written and handed over before you start.

## Server requirements

These are estimates for a small office (a few people at once, tens of thousands of documents over the years). They are not measured yet, and the final numbers go in the install guide.

| Item | Needed |
| --- | --- |
| Operating system | Windows Server, always on, fixed address on the office network |
| Processor | 4 cores (the invoice reader is the busiest part) |
| Memory | 8 GB minimum, 16 GB comfortable |
| Main drive | SSD, 256 to 500 GB (stored files grow roughly 10 to 50 GB over several years) |
| Backup drive | A second drive, at least as large as the main one, separate from the server's own disk |
| Power | A UPS, so a power cut cannot corrupt a write |
| Free software | Node.js 22.18 or later, PostgreSQL 16, Tailscale |

## Install and configure

Manila is a web app: a Fastify server written in TypeScript, a PostgreSQL 16 database, and a browser interface the server hands out. There is no cloud component.

1. Create an empty PostgreSQL database and a login for Manila that has only the permissions it needs.
2. Build Manila, apply its database migrations, and start it.
3. Put the server's settings in an environment configuration on the server only. They cover the database connection, the folder where files are stored, secret keys, and the mailbox login (seven `MANILA_MAIL_*` settings, named in the README under Configuration; the password, or the "app password" the mail provider issues for programs, is one of them). **No secret ever goes in the project's code or repository.**
4. Register Manila as a Windows service that restarts itself if it stops. Run it as **one process only**, because the sign-in protection keeps its counters inside that process.
5. Create the first Admin with the create-admin command. That command asks for the password at the keyboard. The Admin then creates everyone else on the Users screen.
6. If a person is ever stuck waiting after wrong passwords, an Admin resets them on the Users screen. There is also a server command that clears every wait.

## Network and security

Manila is never put on the public internet. Staff away from the office reach it only through Tailscale.

- **Firewall:** allow the office network and Tailscale only. Open no ports to the internet.
- **HTTPS:** serve Manila over HTTPS with the production setting switched on, so the sign-in cookie is marked secure. Phones will also need it for the planned live-camera scanning. A certificate approach for an internal name is to be agreed with you.
- **Real client address:** if a proxy or Tailscale Serve sits in front of Manila, it must pass on each person's real address. Otherwise everyone shares one sign-in counter, and twenty wrong passwords from anyone would slow everyone down.
- **Database login:** give Manila's database login no permission to truncate tables. Its audit trail is protected by database rules, and this closes the last gap.
- **Secrets:** passwords, keys and the mailbox login live only in the server's configuration, and in your password manager.
- **Nothing leaves the server:** no invoice, receipt or card detail is sent to any outside service, AI services included. The only outbound traffic is the mailbox connection and the encrypted backup upload. The mailbox connection is outbound only, from the server to the mail provider: IMAP over TLS (port 993) to read and organise the mailbox, and SMTP over TLS (port 465, or 587 with encryption required) to send a forward. Allow those two outbound connections in the firewall; nothing needs to reach Manila from the mail provider. Certificates are always checked. Run `pnpm mail-check` on the server after the settings are in place: it prints only counts.

## Backups

Two layers, using what the company already has.

1. **Nightly to a second drive.** A database dump, plus a copy of the stored files folder. Stored files never change once written, so each night only new files need copying.
2. **Off-site to the backup service.** The nightly copy is encrypted on the server before it is uploaded, so the service never holds readable data. The encryption key is held by the owner and kept apart from the server.

**Keeping history:** 7 daily, 4 weekly and 12 monthly copies.

**Failures:** if a night's backup fails, the Admin sees a message in Manila.

**Also back up** a sealed copy of the server's settings file. Without it a restore cannot start. It goes in a password manager, not into the backup folder.

Questions for you about the off-site backup service are listed below.

## Restore test and handoff

Before go-live, one full restore is done onto a spare machine from the off-site copy, then repeated every few months. A backup nobody has restored is not trustworthy.

What you will receive:

- The project's repository access, README and changelog.
- A list of every setting the server needs, by name. The values are handed over separately, never by email.
- A step-by-step runbook for: installing, starting and stopping Manila, updating it, running a backup, restoring one, resetting sign-in waits, and creating an Admin.
- An emergency page: what to do if the server dies, if a backup fails, or if someone is locked out.
- A list of who holds the encryption key and the passwords, and which second person knows where they are.

## Questions for you, and what can change

Answers now save rework later. Anything here can be changed.

1. Which Windows Server version is available, and is there a spare machine for the restore test?
2. Is there a UPS, and a fixed address for the server?
3. Does the company's off-site backup plan support a scheduled backup of a Windows Server folder, with room for the expected size and a private encryption key you control? If not, what would you use to encrypt before upload?
4. Which way would you prefer to run Manila as a Windows service?
5. What is your preference for HTTPS on an internal name?
6. Is Tailscale acceptable to you, and who will manage its accounts?
7. Is a database login without the truncate permission straightforward on your side?
8. Anything here you want done differently, or that conflicts with how the rest of the office is set up?

Reply to the owner with answers or concerns. Nothing needs to be installed yet.
