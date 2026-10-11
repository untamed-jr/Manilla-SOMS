# Plan 2 owner checklist (version 0.3.0-beta)

Written for the owner. No commands, no code. You need an iPhone. If someone in the office has an older iPhone, use it once too (step 3.12).

## 1. What Plan 2 does now

- Every screen fits a phone. The links at the top are under a **Menu** button, windows fill the phone screen with their buttons at the bottom, and nothing needs sideways scrolling.
- On an iPhone, Manila can be added to the Home Screen. It then opens full screen, like an app, with a **Back** button at the top.
- In Open Bills, while bills are ticked, a bar at the bottom of the phone screen says how many and has **Attach receipt**, so you do not have to scroll back up.
- **Scan with camera** inside **Add document**: take a photo of each page of a paper invoice, receipt, credit memo or other document. Manila finds the page in the photo, straightens it and trims the table away, like the Notes app's scanner. It keeps the paper's colours as they are. If it cannot find the page, you can use the whole photo or take it again.
- Manila keeps the whole scan as one PDF, one page per photo, and files it exactly like a file you chose. Pages can be turned, retaken, moved up or removed first.
- A document can have up to 50 pages. A longer scan is saved as Part 1 and Part 2, as an Other document (for example a statement).
- If the phone loses its connection while saving, pressing **Save** again never files a second copy.

What to expect from the scanner: it does well with a flat page on a darker, plain surface in good light. It is good, but not as polished as the iPhone's own scanner: it does not remove shadows or glare and does not whiten the paper, and it may not find a white page on a white desk.

## 2. Part A: on the demo, any time

The coordinator sends you the demo link (invented data only; nothing is saved). Open it on your iPhone in Safari.

1. Sign in as **filer**. Choose **Menu**, then **Open Bills**. Check that nothing on the screen needs sideways scrolling and every button is easy to tap.
2. Tick two bills of the same vendor. A bar at the bottom says "2 bills ticked" with **Attach receipt**. Tap it; the attach window opens. Choose **Cancel**.
3. Choose **Add document**. The window fills the screen. Tap the **Total** box: the number keys appear and the **Save** button can still be reached. Type 11 and tap another box: it reads 11.00.
4. Choose **Scan with camera**, then **Take a photo**. If your phone asks whether the browser may use the camera, allow it. Put a printed page on a dark table and photograph it from a slight angle. Manila shows "Check page 1" with the page straightened and the table trimmed away. Choose **Use this page**. (If the camera does not open inside the demo page, take the photo with the phone's camera app first and use **Add photos already taken**.)
5. Choose **Take another page** and photograph a second page while holding the phone sideways. It should still appear upright. If a page is sideways, choose **Turn** until it is right.
6. Tap a page's picture to see it larger. Small print should be readable, and the colours should look like the paper (a coloured logo stays coloured). Choose **Close**.
7. Choose **Use the whole photo** on page 2: it now shows the whole photo, table included. Choose **Use the found page** to go back.
8. Choose **Retake** on page 1 and take it again. Choose **Move up** on page 2, then **Remove** on one page.
9. Choose **Use these pages**. The window says "Scan, 1 page" (or how many you kept). Choose **Invoice**, fill in the details and **Save**. The invoice appears in Open Bills.
10. **The 50-page split:** choose **Add document**, **Scan with camera**, then **Use 10 sample pages (demo)** six times. When page 51 arrives, Manila says "This scan will be saved as Part 1 and Part 2." Choose **Use these pages**, then **Invoice**: Manila says an invoice can have at most 50 pages. Choose **Other document**, type "Statement", choose a folder and **Save**. Two documents appear in that folder: "Statement, part 1 of 2" and "Statement, part 2 of 2".
11. On a computer, open the same link, choose **Add document**, **Scan with camera** and **Use a sample page (demo)**, and save it the same way.

## 3. Part B: on the real Manila, once it is installed on the office server (Plan 7)

Do these on the office Wi-Fi first, then once away from the office through Tailscale.

1. **Add Manila to the Home Screen:** open Manila in Safari. The Sign in page shows a tip about the Home Screen. Tap the Share button, then **Add to Home Screen**, then **Add**. The Manila folder icon appears on the Home Screen.
2. **Full screen over the office's plain address:** Manila is not yet on a secure (HTTPS) address, so iPhone may or may not open it as an app. Tap the icon. Manila should open full screen, with no Safari address bar, and the top bar should sit below the clock and battery, not under them. **If it opens inside Safari instead, or looks wrong, tell the coordinator:** the fallback is a small change that makes the icon open Manila in Safari, which works the same way otherwise.
3. **Sign in inside the app:** the app asks you to sign in even if you are signed in in Safari. That is expected: on an iPhone the app and Safari keep separate sign-ins. Sign in once. Leave the app alone for more than 30 minutes and come back: it asks you to sign in again, just like Safari.
4. **Moving around without a browser bar:** open a drawer, then a folder. The **Back** button at the top takes you back one step; the name Manila at the top takes you Home.
5. **Opening a document in the app:** open an invoice from Open Bills. The iPhone shows it full screen. Swipe from the left edge of the screen to the right to come back to Manila. **If you cannot get back, tell the coordinator.**
6. **A real scan in the app:** scan a two-page invoice from a real vendor as in Part A, and file it to Open Bills. On a computer, open it from Open Bills: one PDF, two pages, both upright, straight, trimmed and readable.
7. **Try the hard cases** and note for each whether Manila found the page, and whether the result is good enough to read:
   1. a page on a dark table
   2. a crumpled receipt (smooth it a little, but not flat)
   3. a page with glare from a lamp or window across part of it
   4. a long, thin till receipt on a light-coloured desk
   5. a page with one corner outside the photo (Manila should say part of the page is outside the photo)
   6. two pages side by side in one photo
   7. a white page on a white desk (Manila may not find it; **Use the whole photo** should still work)
8. **A photo from the photo library:** take a photo of a page with the iPhone's Camera app, then in Manila choose **Scan with camera** and **Add photos already taken** and pick it. It should be accepted and straightened. If Manila says the photo could not be opened, tell the coordinator.
9. **A scanned receipt in a bundle:** scan a receipt, save it (it waits under Receipts waiting to be attached), choose **Attach to bills**, tick the bill and attach. Download the bundle: the receipt's pages come first.
10. **Saving with a bad connection:** fill in a scan, turn on **Airplane mode**, and choose **Save**. Manila says it could not reach the server, and your pages and details are still there. Turn Airplane mode off and choose **Save** again. Open Bills shows the invoice once.
11. **Camera refused:** in the iPhone's Settings, take away the camera permission (Settings, Safari, Camera, then Deny). Choose **Scan with camera**, then **Take a photo**. If the camera does not open, the hint on the screen tells you what to do; **Add photos already taken** still works. Give the permission back afterwards.
12. **Many pages, and an older iPhone:** scan a statement of 10 pages or more, once on your iPhone and once on the oldest iPhone in the office. It saves as one document. If the older phone slows down badly, closes the page, or restarts Safari, tell the coordinator.
13. **Status bar and edges:** in the app, check the top bar sits below the clock and battery and nothing is hidden behind the rounded corners or the line at the bottom of the screen (on a phone without a Home button, the buttons at the bottom of a window should sit above that line). Turn the phone sideways: the screens still fit.
14. **Rubber-banding:** in a long window (Add document with a scan) drag past the top and bottom. The window may bounce, but the page behind it must not move, and a drag inside the window must not pull the whole app down.
15. **Keyboards:** tap each box in Add document. Amounts and the Total show number keys; Vendor and What is it? show letters with a capital at the start of each word and no automatic corrections; invoice numbers show capitals. The **Save** button must still be reachable with the keyboard up (scroll the window if you need to). The keyboard's **Next** key moves to the next box, and Enter never saves by itself.
16. **Suggestions in Vendor and What is it?:** start typing a vendor you know. A list of suggestions should appear (iPhones show them above the keyboard); choosing one fills the box. In What is it?, suggestions such as W-9 and Contract should appear. If no suggestions appear on your iPhone, tell the coordinator; typing still works.
17. **A photo tagged sideways:** the test picture. In Part A step 5 you held the phone sideways. Also add one photo from the photo library that was taken with the phone on its side. It must come out upright, exactly once (not sideways, not upside down).
18. **The question left open:** scan 51 pages (use the sample pages in the demo), choose Other document, type a label such as "Statement", and **Save**. When the first part has saved and the second has failed (switch on Airplane mode just before pressing Save), the screen says Part 1 was saved. Before pressing Save again, change the label or remove a page, then Save. Tell the coordinator exactly what Manila did (the questions below explain why). You do not need to do this more than once.

## 4. Checked only by automatic tests, not on a real phone

- The phone layout at the sizes of a small and a large phone, in Chrome's phone mode on a computer (not on a real iPhone).
- The camera step is tested with photo files handed to the camera box, not a real camera.
- The page finder is tested on drawn pictures (pages on tables, glare, curled pages, two pages, low-contrast receipts) and a few drawn photos, not on photos of real paper. Part B, step 7 is the real test.
- The iPhone's own behaviour (Safari, the full-screen app, the keyboard covering the screen, photos from the photo library) is only checked by you, in Parts A and B.

## 5. Questions for you

One question, in plain words: after Part 1 of a two-part scan has been saved and Part 2 did not go through, what should happen if you then change the label or the pages before pressing Save again? Today Manila does not stop you: Part 2 would be filed under the changed label ("Statement" and "Statement 2024", say), or Part 1 would be saved a second time. It is rare. The choices: (a) leave it as it is, (b) lock the label and the pages once Part 1 is saved, with a message, or (c) ask "Part 1 is already saved. Start again?". The default is (a) until you say otherwise. Step 18 above shows you what happens.
