# Changelog

What changed in each version, in plain English. Versions use x.y.z. Releases before go-live are `0.y.z-beta`.

## Unreleased

## 0.1.0-beta

The core cabinet works from end to end. Not yet installed on the office server.

- Everyone signs in with their own login. There are three kinds of people: Admin, Filer and Viewer. Sessions end after 30 minutes without use.
- The filing cabinet has a drawer for each year and a manila folder for each vendor. Folders can be added, renamed, archived and, by an Admin, deleted when empty.
- Invoices and receipts can be uploaded (PDF, JPG, PNG or iPhone photos). Manila warns about a possible duplicate invoice number.
- Open Bills lists every unpaid invoice by vendor, with search and vendor buttons.
- Tick the bills a receipt paid and attach the receipt: Manila files them together as a Paid bundle in the right year. A bundle can be added to, have a receipt replaced, or be unfiled.
- Other documents (such as a W-9 or a contract) can be filed straight into a folder and marked Permanent. A Permanent document shows in that folder every later year, and a folder that shows one cannot be deleted.
- Renaming a vendor's folder also teaches Manila the new name as another spelling of that vendor. A folder you made yourself with a vendor's name is used for that vendor's invoices rather than getting a second folder.
- A bundle downloads or prints as one combined PDF; the original files are never changed.
- The Trash holds documents removed by mistake. Admins and Filers can restore them; only an Admin can delete for good or empty the Trash, and is asked every 90 days whether to clear it.
- Admins can add users, change roles, switch people off and set new passwords.
- The audit trail records every change, and an Admin can filter it by person, action, vendor and dates. Entries can never be edited or deleted.
- Checked by more than 550 automated tests and four end-to-end journeys in a real browser.

Not built yet: a screen to correct a document's vendor, invoice number, dates, PO or total (until then a typo means moving the document to the Trash and uploading it again), phone camera, automatic reading, the Inbox tray, search across the cabinet, closing the year, the card wallet, the server install and a settings screen.
