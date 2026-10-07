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

The same site in a small-screen layout, with a home-screen icon. Every control is at least 44 px tall. Camera scanning is added in Plan 2.

## Wording

Plain English, matching the spec. Examples: "You've selected two receipts for this bundle. Did you mean to include both?", "This vendor already has invoice # N. File it anyway?", "The Trash has N items. Clear it now?" Error messages come from the server and say what to do next.

## Principles

- Familiar to someone who files paper: nothing to relearn.
- Calm, uncluttered, large readable text and targets.
- The screens hold no rules; they show what the server allows and report what it refuses.
- Color is never the only signal; tags carry words.
