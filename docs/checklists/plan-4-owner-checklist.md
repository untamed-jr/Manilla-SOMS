# Plan 4 owner checklist (version v0.5.0)

Written for the owner. No code. Part A needs only the demo link. Part B needs the real server (after Plan 7) and a **test mailbox**. Part C is the December trial on the real accounting mailbox.

**One rule for the whole checklist:** never type or paste the mailbox password into a chat, an email or a document, and never send it to the coordinator. Only the person who runs the server types it, once, into the server's own settings.

## 1. What Plan 4 does now

- **Inbox** (for Admins and Filers) shows the shared mailbox inside Manila, with all of its mail folders. Manila reads it live from the mail provider: a change made in the provider's own website shows in Manila within a minute (the Inbox refreshes itself), or when you open the Inbox again, and a change made in Manila shows on the provider's website at once.
- Each email has a **label**: Invoice, Receipt, Other, Likely junk or Ask the Accountant. One click on the label lets you choose a different one. Manila remembers your correction for that sender.
- **File this** (on a PDF or picture attached to an email) opens the same window as Add document, already filled in with what Manila read. You check it, answer the usual questions (a new vendor, a new folder), and press **Save**. The document goes to Open Bills (or is filed directly), and the email moves to the **RECEIVED** folder.
- **Attach to bills** (on a receipt email) saves the receipt, even when the receipt is only the email's own text (Manila turns the email into a PDF), and opens the window that suggests which bills it paid.
- After you file an **invoice**, Manila can offer **Forward to rehab**. The box is ticked by itself when the PO looks like a rehab PO (five numbers and two letters, such as 12345-PM). Nothing is sent until you press **Done**. The subject is the vendor and the invoice number, for example `PINECREST SUPPLY INVOICE # PC-4410`, with no PO.
- You can also **Forward**, **Move to…** and **Delete** an email. **Delete** moves it to the mailbox's deleted items, where the mail provider's website can bring it back. Deleting from there asks **Delete forever?**
- An email with several attachments does not move until every attachment is dealt with. **Done with this email** marks the rest as not needed.
- Opening an email does not change it in the mailbox (it is not marked as read). Manila marks it as read only when it is filed.
- An email shows with its own layout and colours, in a locked frame. Pictures that sit on the internet are not loaded (loading them would tell the sender you opened the email).
- When the mailbox cannot be reached, the Inbox says so and offers **Retry**. Open Bills and the cabinet keep working. A move that failed is tried again by itself until it works, and meanwhile the email shows **Already filed, waiting to move** and cannot be filed twice.
- **Manila never files, moves or deletes an email by itself.** A person always starts it. Nothing is sent outside the server except a forward that you send.

## 2. Part A: on the demo, any time

The coordinator sends you the demo link (invented data only; nothing is saved). Sign in as **filer**, then choose **Inbox**.

1. Look at the list. Each email has a label. Click the label on "Quick question about Thursday" and choose **Likely junk**. It changes at once.
2. Click "Invoice CR-7201 from Cedar Ridge Supply". Choose **File this** next to the PDF. The window opens already filled in, with a small **Read by Manila** tag on each box. The PO number is 30215-PM. Press **Save**.
3. A window asks **Forward to rehab?** with the box already ticked, and shows the subject `CEDAR RIDGE SUPPLY INVOICE # CR-7201`. Press **Done**. It says **Sent.** (In the demo nothing is really sent.) Then the page says the email moved to RECEIVED.
4. Click "Payment receipt from Brightwater Mobility Parts". Choose **Attach to bills**. Bills it probably paid are marked **Suggested**. Press **Accept suggestions**, then **Attach and file**.
5. Click "Payment confirmation from Harbor Lane Linens". It has no attachment: its own text is the receipt. Choose **Attach to bills**. The window says "The email itself, saved as a PDF".
6. Click "Spring price list". The email shows in its own colours and layout. A line says one picture from the internet is hidden. There is no **Show pictures** button.
7. Click the little box beside "Weekly deals on seat cushions" and the one beside "Quick question about Thursday", or press **Select all Likely junk**. Press **Delete**. Manila asks first. In the demo, they disappear from the list.
8. To see the message you get when the mailbox is down, add `?mailbox=down` at the very end of the demo's web address (for example `…#/login?mailbox=down`), press Enter, then press **F5** to reload the page, sign in again as **filer** and choose **Inbox**. You see "The mailbox cannot be reached right now…" with **Retry**. Choose **Open Bills**: it still works. (`?mailbox=not-set-up` shows the message for a mailbox that has not been set up.)
9. Sign in as **viewer**. There is no **Inbox** link.
10. Sign in as **admin**. In **Inbox**, press **Inbox settings**. You see the three settings: move filed emails automatically, the folder they move to, and the rehab forwarding address.

## 3. Part B: on the real Manila with a test mailbox (after Plan 7)

You are the one who needs to arrange the mailbox. The person who runs the server does the typing. Please do this with a **test mailbox**, not the real accounting mailbox.

### What to get ready (you and your mail provider)

1. **A test mailbox** at your mail provider, with its own address (for example `manila-test@example.com`). Ask your provider to make one. It can be removed afterwards.
2. **Ask your mail provider these questions** and write the answers down:
   - Can a program sign in to this mailbox with its normal password, or does the provider require a separate **"app password"** made just for programs? (If an app password is needed, the provider's website has a place to make one. It is a long password, shown once.)
   - What are the provider's **IMAP** server name and **SMTP** server name? (They look like `mail.yourprovider.com`.) Manila uses IMAP port 993 and SMTP port 465, both encrypted.
3. **A folder called RECEIVED** in the test mailbox. Make it on the provider's website (it is a normal folder). Manila never makes a mail folder by itself.
4. **The rehab forwarding address**: the email address where invoices with a rehab PO should be forwarded. For the test, use an address you can read yourself, so you can see what arrives. You type it into **Inbox settings** in Manila, as an Admin. It is never written into any file of the project.

### What the person who runs the server does

5. They add the mailbox login to the server's own settings (a file called `apps/server/.env`, or the server's environment settings). The names are in the README under **Configuration**: `MANILA_MAIL_ADDRESS`, `MANILA_MAIL_USER`, `MANILA_MAIL_PASSWORD`, `MANILA_MAIL_IMAP_HOST`, `MANILA_MAIL_IMAP_PORT`, `MANILA_MAIL_SMTP_HOST` and `MANILA_MAIL_SMTP_PORT`. You give them the address, the user name, the server names and the password (or app password) in person, or by whatever way you normally share passwords. **Not in a chat with the coordinator.**
6. On the server they open a terminal in the Manila folder, type `pnpm mail-check` and press Enter. It prints whether signing in worked and a few counts (how many folders, how many emails in the Inbox, and whether RECEIVED, Sent and deleted items exist). It never prints a name, an address or a subject. **Send the coordinator what it prints.** If it says it could not sign in, check the user name and password (and whether an app password is needed).
7. They restart Manila.

### What you check

8. Sign in as an **Admin**, choose **Inbox**, press **Inbox settings**, make sure **Move them to** says RECEIVED, and type the rehab address. Press **Save**.
9. **Send the test mailbox** from your own email: two invoices with a PDF attached (one with a rehab PO such as 12345-PM), a receipt with a PDF, a receipt that is only in the email's text (for example a "payment confirmation"), and a newsletter. Forwarding real emails is fine; they stay in the mailbox and on the server.
10. Open the **Inbox** (or wait up to a minute for it to refresh). Check each email has a sensible label. Change one label and check it changes.
11. **File this** on the first invoice. Check it filled in what it could. Answer the questions and **Save**. Check the bill is in Open Bills and the email is now in **RECEIVED** (in the Inbox and on the provider's website).
12. **File this** on the second invoice (the one with the rehab PO), tick **Forward to rehab**, press **Done**, and check the forward arrives at the address you can read, with the invoice attached and the subject `VENDOR INVOICE # number`.
13. **Attach to bills** on the receipt with the PDF. Then on the receipt that is only text: check Manila saves a PDF of the email.
14. **Move to…** one email to another folder, and **Delete** one. Check each on the provider's website.
15. On the provider's website, move an email yourself. In Manila, wait up to a minute, or leave the Inbox and open it again: the Inbox shows the change.
16. Switch off the test mailbox's internet access, or ask the person who runs the server to stop the mail connection (for example by giving a wrong server name). The Inbox should say the mailbox cannot be reached, with **Retry**, and Open Bills should still work.

### What only the tests check (nothing for you to do)

Two people filing the same email at the same moment, a move retried after the server restarts, hostile attachments and emails, and one company's emails never reaching another's.

## 4. Part C: the December trial on the real mailbox (accounting@)

Only after Part B went well. The coordinator and you agree the day. The person who runs the server changes the mailbox login in the server's settings to the real accounting mailbox, creates the **RECEIVED** folder there, and runs `pnpm mail-check` again. Then you work through your real invoices with **File this** for a few days and tell the coordinator what felt wrong.

## 5. Questions for you

- **Forward to rehab** is offered after you file an invoice; you press **Done** to send. Manila does not send by itself. Is that what you meant, or do you want it to send with no button press?
- When you move or delete an email yourself and the mail provider does not answer, a filed email that was waiting to move is **not** moved automatically afterwards. You would move it by hand. Fine as it is?
- The open email shows no **To** line yet. Do you need it?
- Decided (December 10, 2026): pictures that sit on the internet are never loaded in an email, and there is no **Show pictures** button. Pictures inside the email itself do show. Only an Admin sees the mailbox's own address on the Inbox screen; a Filer does not (a Filer still sees the rehab address and the folder filed emails move to).
