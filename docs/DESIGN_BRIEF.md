# Design Brief: the Simple view

Version 1.0.0 has one look, the Simple view. A 3D view may follow later. Details come from spec section 4.6 and Plan 1, Task 13. The private design canvas "Cabinet layout options", design D, is a reference only.

## Idea

A steel filing cabinet that works like the paper one. Manila folders sit in drawers, one drawer per year, with Open Bills as a folder beside the cabinet.

## Colors

| Use | Color |
|---|---|
| Cabinet body | `#55616B` |
| Drawer fronts | `#7C8892` |
| Manila folder body | `#EBD59C` |
| Folder tab | `#E3C87F` |
| Page ground | `#E7E3DA` |
| Top bar | `#2F363C` |
| Text | `#2B2620` |

## Fonts

Public Sans for text. IBM Plex Mono for invoice numbers, PO numbers and amounts.

## Layout

- **Home:** the cabinet with drawers, newest on top, and the Open Bills folder beside it showing its count. Open Bills stays in view while scrolling (sticky).
- **Drawers build up over time:** one in 2027, two in 2028, and so on. The two newest show as full drawers; from the third year a small "View older years (N)" button reveals the rest.
- **Open a drawer:** that year's folders A to Z, with tabs. Hovering lifts a folder. Above them: "Find a vendor folder" and an A to Z strip (All plus letters, letters with no folders disabled), and "Showing N of M folders."
- **Open a folder:** documents newest first. A bundle shows the receipt on top with its invoices beneath, like paper clipped together. Tags: Paid, No payment, Permanent.
- **Open Bills:** its own search box, a row of vendor buttons with counts, "Showing N of M open bills," bills grouped by vendor with tick boxes.
- Version at the foot of every screen.

## Phone

The same site in a small-screen layout. Every control is at least 44 px tall and nothing scrolls sideways.

- **Menu:** on a phone the links, the user's name and Sign out sit behind a **Menu** button at the top right. It closes after a choice.
- **Sheets:** a window (Add document, Edit details, Attach receipt, the questions Manila asks) fills the phone screen. The title is at the top and the buttons stay in view at the bottom, also with the keyboard up. Each box asks the phone for the right keyboard (numbers for amounts, and so on).
- **Bills ticked:** in Open Bills a bar at the bottom of the screen says how many are ticked and has **Attach receipt**.
- **The iPhone app:** added to the Home Screen (Share, Add to Home Screen) Manila opens full screen with a **Back** button next to the name; the name goes Home. A document opens in the same window; swipe from the left edge to come back. The app keeps its own sign-in, separate from Safari.
- **Scan pages:** **Scan with camera** inside Add document. **Take a photo** (or **Add photos already taken**) shows **Check page**: the page straightened and trimmed, with **Use this page**, **Retake** and **Use the whole photo**. The Pages list can Turn, Retake, Move up, Remove and enlarge each page. **Use these pages** goes back to Add document, which says "Scan, 2 pages". More than 50 pages says it will be saved as Part 1 and Part 2 (Other document only).

## Wording

Plain English, matching the spec. Examples: "You've selected two receipts for this bundle. Did you mean to include both?", "This vendor already has invoice # N. File it anyway?", "The Trash has N items. Clear it now?" Error messages come from the server and say what to do next.

## The confirm screen (Plan 3)

A single quiet line above the boxes says what Manila is doing; filled boxes carry a small **Read by Manila** tag under them, in the same pill style as other tags; **Suggested** uses the same pill. The split offer is a line of words with two ordinary buttons (**Make 2 separate documents**, **Keep as one document**). Manila never fills a box by surprise: the person always sees what was filled and can change it.

## The Inbox tray (Plan 4)

Two columns on a computer: the mail folders (Inbox first, then RECEIVED, then A to Z, each with its unread count), the list of emails and the open email. On a phone the folders become a picker at the top and an open email is its own view with **Back**. Each email row shows who, the subject, when, a paper clip when it has attachments, and a coloured label chip that opens the five labels with one tap; what Manila has done with it ("Filed", "Already filed, waiting to move", "Receipt saved, waiting to be attached") is a small tag in the same pill style as **Read by Manila**. An email with its own layout is shown in a locked frame with a thin border, never mixed into Manila's own page. **File this** and **Attach to bills** reuse the Add document window, with the file named instead of chosen. When the mailbox is down, a calm message and **Retry** replace the list; the rest of the app is untouched.

## Principles

- Familiar to someone who files paper: nothing to relearn.
- Calm, uncluttered, large readable text and targets.
- The screens hold no rules; they show what the server allows and report what it refuses.
- Color is never the only signal; tags carry words.
