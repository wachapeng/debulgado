# Debulgado's Coffee Shop POS

A point-of-sale web app with sales history, statistics, inventory and simple accounting, hosted on Vercel at
**https://debulgado.vercel.app**. Open the address on any laptop (or phone) and sell.
Sales are saved on the device first, so it keeps working without internet and uploads
everything when the connection comes back.

## What's in this folder

```
index.py                  starts the server (Vercel finds it by itself)
vercel.json               Vercel settings: Flask, server in Singapore
requirements.txt          Python packages Vercel installs
config.py                 settings for running on your own PC (online, use Vercel's Environment Variables)
database/
  debulgado_pos.sql       the MySQL database: tables, report views, and your menu
app/                      the server, in Model-View-Controller form
  models/                 read and write the database (orders, menu, shop, devices, stock, accounting, online orders, backup)
  controllers/            handle each request (sign-in, sync, backup download, pages)
  routes.py               which web address goes to which controller
  database.py             connects to MySQL (and keeps a few connections open between requests)
public/                   the views: the app that runs in the browser
  index.html              the POS
  order.html              the customer's order page (opened from the order QR)
  js/models  js/views  js/controllers  js/services
  js/order/               the customer's order page (model, view, controller)
  js/vendor/              QR code and barcode libraries (see README.txt there)
  css/app.css             the whole look (colors, outlines, shadows, phone layout)
  fonts/                  Karla and Playfair Display SC, bundled so the app looks right offline
```

## Put it online (one time, about 15 minutes)

Vercel runs the app but can't keep files, so the shop's data lives in a free online
MySQL database. These steps use **TiDB Cloud**, which speaks MySQL and has a free plan.

### Step 1. Create the database (TiDB Cloud)

1. Sign up at **tidbcloud.com** (free; no card needed for the free plan).
2. Create a **Starter** cluster.
   - **Region:** pick **Singapore** if it's in the list. It's closest to the Philippines and to the Vercel server, so sales upload faster.
3. Open the cluster, then click **Connect** (top right).
4. Choose **Connection Type: Public**, **Connect With: General**, then click **Generate Password**.
5. Keep that window open. You need its **Host**, **Port**, **User** and **Password** in the next step.

You don't need to create tables or import anything. The app builds them itself on its first run.

### Step 2. Give Vercel the database details

1. In Vercel, open the **debulgado** project, then **Settings → Environment Variables**.
2. Add these five variables, with **Production** and **Preview** both ticked.
   You can paste all five at once into the first Key box:
   ```
   MYSQL_HOST=gateway01.ap-southeast-1.prod.aws.tidbcloud.com
   MYSQL_PORT=4000
   MYSQL_USER=xxxxxxxx.root
   MYSQL_PASSWORD=the-password-you-generated
   MYSQL_DATABASE=debulgado
   ```
   - Use your own host, user and password from TiDB.
   - `debulgado` is created automatically.
3. Click **Save**.

The passwords stay in Vercel, never in your GitHub repository.

### Step 3. Replace the old version in your GitHub repository

The repository still has the previous version (with `package.json`, `server/`, `android/` and so on).
Those old files must go, or Vercel may build the wrong thing.

1. Open your local copy of the `debulgado` repository.
2. Delete everything in it **except the hidden `.git` folder**.
3. Unzip `debulgado-pos.zip` and copy everything **inside** its `debulgado-pos` folder into the repository folder.
4. Commit and push to `main`:
   - **GitHub Desktop:** write a summary such as "Version 3", click **Commit to main**, then **Push origin**.
   - **Command line:**
     ```
     git add -A
     git commit -m "Version 3: Flask + MySQL"
     git push
     ```

Vercel builds and publishes it by itself in about a minute (watch **Deployments**).

### Step 4. Open it

Go to **https://debulgado.vercel.app**. The first screen asks you to **create the shop password**.
That's it.

If it says **"The server needs its database"**, the Environment Variables weren't there when it was built.
Open **Deployments**, click **⋯** on the newest one, then **Redeploy**.

## Using it on the desktop

- **First laptop:** create the shop password.
- **Each other laptop or phone:** open the same address, enter the shop password once, and name the device.
  - Each device gets its own receipt letter (C for "Counter laptop"), so receipt numbers never clash.
- **Install it like a program:** Settings → **Install app**, or the install icon in Chrome or Edge's address bar.
  It gets its own window and icon, and opens even without internet.
- **The badge in the corner** shows the sync state: "Synced just now", "Offline · 3 to upload", or "Signed out".
  - When the internet comes back, it reconnects by itself within seconds. No reload needed.
  - This works even when the Wi-Fi stays connected and only the internet behind it drops.
- **Product photos:** Menu → **Edit** on a product → **Upload photo** (or drag a picture onto the box).
  - A "Place the photo" window opens. Drag to move the photo, and zoom with the slider, the mouse wheel or two fingers.
  - **Show whole photo** fits all of it in the square, so nothing is cut. **Fill the square** fills the card.
  - **Adjust** re-opens the window later.
  - The square photo is saved as a small JPEG in the `products.image` column, and shown on the POS card.
  - It reaches the other devices on the next sync and works offline.
- **Category colors:** each product card has a thin border around its picture, and a dot, in its category's color.
  - Change a category's color in Menu → Categories → **Edit**.
- **Photo grid or menu list:** the two buttons next to the search box on the POS.
  - **Photo grid** shows the product cards with pictures.
  - **Menu list** shows one panel per category, with each product on one line and its price. Tap a line to add it; **−** and **+** appear once it is on the order.
  - Each device remembers its choice. It is also in Settings → **Products on the POS**.
- **Card size** (Small, Medium, Large) is in Settings → **Product cards**. It is no longer on the POS screen.
- **The order ticket** shows each item's picture, its category, the price in a strong color, and round **−** / **+** buttons.
- **Taking payment:** tap **Pay** on the order ticket.
  - The payment window has the discount, **Cash** or **Online payment**, the amount tendered (or the optional reference number), and the change.
  - **Online payment** covers GCash, Maya, bank transfer and the like. Receipts, History, Statistics and Accounting all say "Online payment".
  - **Confirm payment** records the sale.
- **The logo** is on the sign-in screen, at the top of the side bar, on receipts, on the printed order QR poster, and as the app icon (`public/icons`).
  - `icons/logo.png` is the full logo and `icons/logo-mark.png` the cup on its own, both on a see-through background. In dark mode the logo is drawn in cream.
  - To change it later, replace those two files and the icons (`icon-192.png`, `icon-512.png`, `maskable-512.png`, `apple-touch-icon.png`, `icon.svg`).
- **Every screen opens with the same heading band** as Accounting: a dark, padded block with the screen's name (POS, History, Statistics, Accounting, Menu, Inventory, Settings).
- **The look (Settings → Appearance → Style):** each device picks one.
  - **Retro** (the default): bold outlines and solid offset shadows ("neubrutalism" from the ui-ux-pro-max design guide). Buttons, cards and chips press down into their shadow when tapped, and headings use Playfair Display SC (small capitals, like a printed menu).
  - **Plain:** the same colors and layout with thin, soft lines, soft shadows, nothing that moves when pressed, and headings in Karla.
  - Everything else uses Karla. Both fonts are in `public/fonts`, so they work offline.
  - Prices and category names are in the coffee-brown accent (gold in dark mode).
  - Light, dark and "Match device" work with both styles (Settings → Theme).
- **Settings** uses the whole width: **This device** on the left (Appearance, This device, Sync and sign-in, Install), **The whole shop** on the right (Shop, Cashiers, Online orders). On a narrow screen they stack.
- **Windows never jump:** a pop-up window keeps its size when you switch inside it (Cash ↔ Online payment, Received ↔ Counted ↔ Wasted, Paid with…). Every window has a border around its edge.
- **Selected means blue:** the chosen category, Dine-in or Take-out, the payment method, add-ons and the products already on the order are bright blue, so they stand out from the brown design.
- **Notifications** pop up in the middle of the screen: **green** when something worked, **red** when there's a problem.
  They go away by themselves (3 seconds, or 5 for a problem) and never block a tap.
- **Deleting from the menu:** the bin button on a product, add-on or category row (on a phone: **Edit**, then **Delete** at the bottom left of the window).
  - It always asks first, and says what goes. Deleting a category deletes its products too ("Delete the category French Toast and its 4 products?").
  - It comes off the menu on every device and on the customers' order page. Past sales keep the names in History and Statistics.
  - It can't be undone. To take something off the menu only for now, untick **On sale in the POS** (or **Show on the POS** for a category) instead.
  - **Remove photo** in a product's window only removes its photo.
- **Changes reach every device, and no device undoes another's:**
  - A delete stays deleted. A device that hasn't heard about it yet can't bring it back, even if someone edits the item there; the item disappears there on its next sync. Saving an item that was already deleted says "… was deleted on another device."
  - An edit sends only what was changed. If one laptop changes the price while a phone (still showing the old menu) changes the name, both changes stay. When two devices change the same thing, the change that reaches the server last is kept. Shop details (Settings → Shop) work the same way.
  - Other devices pick up a menu or shop change at their next online-order check, usually within half a minute (devices with **Receive online orders** off: at their next sync, within 2 minutes or when the screen comes back). A product that was deleted elsewhere also leaves an open order ticket.
- **Menu → Products → Go to:** a row of category chips, each with its number of products, stays at the top while you scroll.
  - Tap one to jump straight to that category.
  - The chip of the category on screen lights up blue as you scroll.
- **Cashier on duty:** a dropdown at the top of the POS, next to the heading.
  - Pick who is at the counter. Each sale saves that name, so receipts, History and Statistics show who rang it up.
  - The names come from **Settings → Cashiers**: type a name and tap **Add**; **×** removes one. The list is shared by all devices (with a manager PIN set, changing it asks for the PIN).
  - Who is on duty is chosen on each device, so two counters can have two cashiers. It is also in Settings → This device.
  - **Edit the cashier list…** at the bottom of the dropdown opens Settings → Cashiers.
- **Statistics → Best sellers** shows the top 15. **Show all** adds the rest to the same table (rank, bar, quantity and sales on every row); **Show the top 15 only** folds it back. Each device remembers the choice.
- **Removing items:** **Remove** asks first. To remove several, tap **Select** on the ticket, tick the items, then **Delete**.
- **Settings → Download database (.sql):** the whole shop database as a MySQL file.
  Import it into phpMyAdmin or XAMPP, or keep it as a backup.
- **Settings → Change shop password:** signs out every other device. Use this if a phone goes missing.
  Their unsent sales stay safe and upload when they sign in again.

## Updating the app later (only GitHub)

You never need to touch Vercel or TiDB again. A new version only needs your GitHub repository:

1. Unzip the new `debulgado-pos.zip`.
2. Copy everything **inside** its `debulgado-pos` folder into your repository folder.
   - Say **Replace** when asked.
   - Don't delete anything first. Keep the hidden `.git` folder.
3. Commit and push to `main` (GitHub Desktop: **Commit to main**, then **Push origin**).

What happens by itself:
- **Vercel** sees the push and publishes the new version in about a minute. Its Environment Variables stay as they are.
- **TiDB** keeps all your data. If a new version needs a new table or column, the app adds it on its first request. Nothing is deleted.
- **Open POS screens** switch to the new version on their own:
  - right away if nothing is on the ticket;
  - otherwise a bar says "A new version is ready", and it switches after the current sale.
  - They look for a new version every 30 minutes while the POS is on screen, and when it comes back on screen.

If a version ever removes a file, the update notes will say which one to delete.

## Accounting (money in and out)

The **Accounting** screen shows the shop's money for the dates you pick.

- **The top band** has **Count the cash** and **Add expense**.
- **Date range:** Today, Yesterday, Last 7 days, Last 30 days, This month, or **Custom date range…** (From and To boxes appear). **Export CSV** is beside it.
- **Four cards:**
  - **Sales received**, split into Cash and Online.
  - **Recorded expenses**, with how much came from the drawer.
  - **Operating balance estimate** = sales − recorded expenses. It turns red when expenses are higher.
  - **Cash drawer:** the last count, with **Exact**, **Short** or **Over**.
- Below them: the **Daily summary** table, **Recent expenses** (with **Add** and **Export**), **Cash counts** and **Expenses by kind**.
- **Sales (money in)** come in by themselves from the POS, split into Cash and Online payment.
- **Expenses (money out):** tap **Add expense** whenever the shop pays for something.
  - Enter the amount, the day it was paid, what it was for (Ingredients & supplies, Rent, Electricity/water/internet, Salaries, Equipment & repairs, Other) and a short description.
  - **Paid with:** *Drawer cash* (taken from the register), *Online* (GCash, Maya, bank transfer…), or *Other* (bank, or the owner's own money).
  - Tap an expense to edit or delete it (asks for the manager PIN if one is set).
  - **From Inventory:** when you record a delivery (Inventory → Update stock → **Received**), you can enter **Paid for it**. That amount is added as an expense ("Vanilla syrup: 2 bottles") by itself.
- **Count the cash** (end of day): enter the starting cash (change fund), then how many of each bill (₱1,000 … ₱20) and the coins.
  - **Expected** = starting cash + cash sales − expenses paid from the drawer.
  - It says **Exact**, **Short by ₱50** or **Over by ₱20**, and keeps the count with an optional note.
  - The starting cash you used last time is filled in for you.
  - A wrong count can be removed (manager PIN) and done again.
- **Daily summary:** a table of every day in the range with paid orders, sales, cash, online, expenses, the balance estimate and the cash count, plus a total row.
- **Export CSV** (opens in Excel or Google Sheets) asks which file you want:
  - **Daily summary:** one row per day with sales, cash, online payments, expenses, the balance estimate and the cash count, plus a total.
  - **Every sale and expense:** one row per receipt (money in) and per expense (money out), with totals and the balance estimate.
  - **Expenses only:** each expense with its kind, how it was paid and the device, plus a total. **Export** on Recent expenses downloads this one directly.
- The balance estimate is not a full profit-and-loss statement. Ingredients only count when you record what you paid for them.

Good to know:
- Expenses and cash counts are saved on the device first (they work offline) and sync to every device.
- A cash count expects the sales other devices have synced. Let them sync before counting.
- In CSV files, a name typed on a customer's phone that looks like a spreadsheet formula (`=…`) is written as plain text, so it can never run in Excel.
- Database tables: `expenses`, `cash_counts`. Report view: `daily_accounts` (sales, expenses and profit per day).
- In the database, Online payment is still stored as `gcash` (`orders.payment_method`, `expenses.paid_with`), so older sales, devices and reports keep matching. Only the words on screen changed.

## Inventory (stock and ingredients)

The **Inventory** screen keeps track of what the shop buys and uses up: milk, coffee beans, cups, syrups…

1. **Add an item:** tap **Add item** and scan its barcode.
   - Scan with a USB or Bluetooth barcode scanner, or with the laptop or phone camera, or type the numbers.
   - For something with no barcode (a syrup you make), tap **This item has no barcode**.
   - Enter its name and the unit it's counted in (ml, g, pcs…), when to warn that it's running low, the cost of one unit (optional), and how many you have now.
   - Use small units: milk in ml, beans in g, cups in pcs.
   - **Bought as** (optional): when you buy it in bottles, packs or boxes, say how much one holds.
     Example: Vanilla syrup counted in **g**, bought as **1 bottle holds 1000 g**. Recipes still use grams (a latte = 20 g), and the stock also shows "= 3 bottles".
2. **Connect products to their ingredients:** Menu → **Edit** a product, then **+ Add ingredient** (or **Scan to add**).
   - Enter how much one serving uses, for example Spanish Latte = 150 ml milk + 18 g beans + 1 cup.
   - Add-ons work the same way: Extra Shot = 18 g beans.
3. **Selling takes stock off by itself.** Each paid sale subtracts its ingredients, add-ons included. Voiding a sale puts them back.
4. **Scan to add one:** scanning an item that is already in the inventory (with **Scan**, **Add item**, or a USB scanner on the Inventory screen) adds one straight away: one bottle (1000 g) for the syrup, 1 for an item without a pack size.
   - A big green notice shows what was added and the new stock, with a sound.
   - **Undo** takes it back. **Other amount** takes it back and opens the update window to enter how many arrived.
   - A barcode that isn't in the inventory yet asks whether to add it as a new item.
5. **Update stock:** tap an item's row or **Update stock**.
   - For items bought in packs, choose whether you're entering bottles or grams. "After saving" shows the result before you save.
   - **Received:** a delivery came in. Adds to the stock.
   - **Counted:** you counted it. Sets the stock to that number.
   - **Wasted:** spilled, expired or broken. Takes it off.
   - **Received** also has **Paid for it (₱)**: fill it in and the delivery's cost goes to Accounting as an expense.
   - **Recent changes** is always shown in the same window: every sale, void, delivery, scan and count for that item.
     Changes made on this device that haven't uploaded yet show first, marked "not uploaded yet". The rest needs the internet.
6. **Running low:**
   - Items at or below their warning level show **Low** or **Out**.
   - The Inventory menu item shows how many need attention.
   - POS cards show **Low stock** or **Out of stock** when an ingredient is running out. You can still sell them.

Good to know:
- Stock is counted on the server, so every device shows the same numbers.
- A sale made offline takes its ingredients off when it uploads.
- Deliveries, counts and waste entered offline upload with the next sync and are never counted twice.
- Database tables: `stock_items`, `recipe_lines`, `stock_moves` (every change, with the reason).

## Online orders (customers order from their own phone)

1. **Print the order QR code:** on the POS, open **Online orders** (under the order ticket), then **Order QR code**, then **Print**.
   - You can also find it in **Settings → Online orders**.
   - Put it on tables, the counter or the menu board inside the shop.
   - It opens the menu on the customer's phone. There is no app to install.
   - The QR code holds the shop's secret key (`/order?k=...`). Opening `/order` without it only says "Scan to order".
2. **30 minutes per scan:** scanning lets that phone order for 30 minutes. A countdown shows at the top ("24 min left").
   - When it runs out, the page closes with **"Time's up. Scan the QR code again"**. Their cart is kept for when they scan.
   - Reloading the page or sharing the link doesn't get around it: the key is removed from the address bar, and the server checks the time too.
   - **How to order guide:** each time the page opens or the QR code is scanned (also for people who have used it before), a short guide opens over the menu: four steps with a small picture each (pick items → View your order → send it with your name → Order status, then pay). **Next** / **Back**, the dots or a swipe move through it; **Skip** (or a tap beside it, or Esc) closes it; the last step's button is **Start ordering**.
     - **Don't show this when I open the page** (a tick box on every step) stops it opening by itself on that phone. The **?** beside the timer at the top right opens it again at any time, and unticking the box there brings it back for every visit.
     - It doesn't open over the "Time's up" screen; after a new scan it opens again. On very short phones (under 600 px tall) the steps show their words without the pictures.
3. **The customer** picks drinks, enters their **name** (required), and taps **Send order**.
   The order goes straight to the POS.
   - **Photo grid or menu list:** the two buttons at the right of the category bar, as on the POS. The menu list shows one panel per category, each item on one line with its price, like the menu board. Tap a line to add it. The phone remembers the choice.
   - **View your order** (the bar at the bottom, once something is picked) gently grows and shrinks, like the Order status button, so it isn't missed. It opens **Your order**.
   - **Your order** (the sheet that opens from the bottom bar) is a list like a menu: one compact row per item, with − n + and the line total, and its **add-ons** right under it. A small phone shows four or five items at once. Dine-in / Take-out, the name and the message scroll with the list; **Send order** stays at the bottom.
   - **Add-ons** show under an item only if they are offered for its category (Menu → Add-ons → **Offer it for**). An add-on offered for no category shows nowhere, so the Add-ons list marks it **Not offered anywhere**, and saving one needs at least one category ticked.
4. **Order status pop-up:** after **Send order**, a pop-up opens over the menu with each order as a ticket. The status is on the ticket: amber for **Waiting**, blue for **At the cashier**, green for **Paid** and red for **Cancelled** or **Removed**. Below that are the steps (Sent → At the cashier → Paid), the items and the total, with the receipt number once paid. **Back to the menu** closes it.
   - **Order status button:** once an order is sent, a green **Order status** button stays at the top of the menu (with the category chips, so it doesn't scroll away). Its pill says how the order stands ("Ana · Waiting", "3 orders · 2 waiting"). While an order waits, or after a status changed, it gently grows and shrinks and its bell swings. Tapping it opens the pop-up. (Phones set to reduce motion don't animate.)
   - **Several orders from one phone** (for example one per person in a group): the tickets are stacked, newest on top, each with its own status.
   - A status change while the customer is on the menu (at the cashier, paid, cancelled) also shows a short notice.
   - **At most 5 orders waiting per phone.** With 5 waiting, **Send order** is greyed out with the reason under it. Once one is paid or cancelled, the phone can send another. The server checks this too (`MAX_WAITING` in `app/models/online_model.py`).
   - All of a phone's waiting orders are checked in one request, so more orders don't mean more requests.
   - **Changing an order:** while a ticket says **Waiting**, it has **Edit order**. That opens **Edit your order** with the order's items, name and message; the customer changes them (and can tap more items on the menu) and taps **Save changes**. **Cancel** leaves the order as it was. A new order they had started in the meantime is kept for later.
     - Once a cashier opens the order (**At the cashier**), it can't be changed from the phone any more: the button goes away, and the server refuses a change that arrives after the cashier opened it (the phone says to tell the cashier). If the cashier **Puts back** the order, it can be changed again.
     - The POS shows a notice ("Ana changed their online order · now ₱708") and the order's card says **Edited** with the time. The 20 minutes before an unopened order is removed count from the last change.
     - One order can be changed up to 10 times (`MAX_EDITS` in `app/models/online_model.py`); the changes need the same 30-minute scan as ordering.
5. **On the POS** the **Online orders** bar lights up with the names, and a sound plays.
   - Tap the bar, then **Open in ticket** on an order. Its items land on the ticket with the customer's name.
   - Take payment as usual. The receipt, History and the CSV show the name.
   - **Put back** returns an order to the list without paying. **Cancel order** removes it.
   - **Message:** the customer can add a note (up to 300 characters, e.g. "less ice"). It shows at the bottom of their order, and on the ticket. A long one is cut to two lines with **Show more**.
6. **Timers:** each order shows how long it has waited (Waiting 3:25).
   - After **7 minutes** without being opened, it moves to a folded section, **Waiting over 7 minutes**, at the bottom of the list. The bar shows "1 waiting over 7 min". Tap the section to open it.
   - After **20 minutes** without being opened (counted from when it was sent, or last changed by the customer), it is removed. The customer's phone says the order was removed and to order again.
   - An order already open on a ticket is never removed while you're serving it.
   - The minutes are set in `app/models/online_model.py` (`LATE_MINUTES`, `EXPIRE_MINUTES`).
7. **Spam:** a phone that sends **10 orders within 30 minutes** is treated as spam.
   - All of that phone's unpaid orders are removed from the list at once, and the phone can't order for 24 hours. Its page says "Ordering is paused on this phone. Please order at the counter."
   - On the POS, the bar says "1 blocked as spam" and an alert pops up.
   - In the Online orders window they have their own red section, **Blocked as spam**: the phone, how many orders, the names used, and **Show the orders**.
   - **Not spam: put the orders back** returns them to the list and lets the phone order again (for example a big group ordering on one phone).
   - **Hide** removes the entry from the window; the phone stays blocked until its 24 hours are up.
   - The numbers are in `app/models/online_model.py` (`SPAM_ORDERS`, `SPAM_MINUTES`, `BLOCK_HOURS`, `SESSION_MINUTES`).
8. **A new QR code:** if a photo of the QR code gets shared outside the shop, open **Order QR code → New QR code** (manager PIN). The printed copies stop working; print the new one.
9. **Closing time:** untick **Taking phone orders** in the Online orders window. Customers then see that phone orders are closed.
10. **Which devices receive online orders:** Settings → This device → **Receive online orders on this device** (on by default).
    - Keep it on for the device(s) at the counter that take payment for phone orders.
    - Turn it off on the others (a second laptop, a manager's phone). They stop checking for online orders by themselves, and their bar says **"Not receiving orders on this device"**. Opening **Online orders** there still shows the list (and refreshes it every 30 seconds while the window is open).

Good to know:
- Prices always come from the shop's menu on the server; a phone can't change them.
- Orders are only paid at the counter, so a prank order costs nothing: cancel it.
- Protection against pranks and spam, all checked on the server:
  - the secret key in the QR code, and 30 minutes per scan;
  - at most 5 orders waiting at a time from one phone;
  - an order can only be changed by the phone that sent it (it holds the order's secret), only while no cashier has it open, and at most 10 times;
  - 10 orders from one phone in 30 minutes = spam (removed and blocked for a day);
  - one internet connection can scan at most 60 times and send at most 30 orders in 10 minutes (shop Wi-Fi puts many customers behind one connection, so these are generous);
  - each phone gets a random id in a cookie the page itself can't read. Someone who clears their browser data counts as a new phone, but still needs the QR code.
- Online orders need the internet. Everything else on the POS still works offline.
- **How fast orders show up:** within about 3 seconds while the customer has been choosing on their phone, and within 30 seconds at most.
  - While a customer is choosing on their phone (and for 90 seconds after their last tap), the POS checks every 3 seconds. Their page tells the server someone is ordering.
  - At other times it checks every 30 seconds, and every 5 minutes when phone orders are closed.
  - It only checks while the POS is on screen, and only on devices set to receive online orders.
  - A customer who scans and sends an order within a few seconds can wait up to 30 seconds for it to show. Anyone who browses the menu first shows up within about 3 seconds.
  - Each check is one request to Vercel. See **Staying inside Vercel's free plan** below.
- The customer page is **https://debulgado.vercel.app/order?k=…** (the full address, with the key, is under the QR code in the Order QR code window).

## Staying inside Vercel's free plan

Vercel's free (Hobby) plan includes, per month, **1,000,000 function requests**, **4 hours of server CPU time** ("Fluid Active CPU") and 1,000,000 CDN requests.
Only three things in the app talk to Vercel's server; every screen except the online-order parts works from the device's own saved data.

| What | How often |
| --- | --- |
| Checking for online orders (POS) | every 3 s while a customer is choosing, else every 30 s, every 5 min when phone orders are closed. Only on screen, only on devices that receive online orders. |
| Sync (POS) | right after each sale or change, when the POS comes back on screen or online, and every 2 minutes while on screen. Never on the timer while hidden. |
| Customer's phone | the scan, a "someone is choosing" note at most every 20 s, the order itself, then its status every 10 s (every 15 s after 2 minutes) until it is paid. |
| New version check (POS) | every 30 minutes while on screen. Vercel's CDN answers most of these without starting the server. |

Rough numbers (10 hours open, 30 phone orders a day):
- a device that receives online orders: about **3,500 requests a day** (about 105,000 a month);
- a device that doesn't: about 400 a day (its syncs);
- customers' phones: about 30 requests per phone order (about 30,000 a month).
- So two receiving devices plus the customers come to about **250,000 requests a month**, a quarter of the limit.

Each request is also cheap on the server: it reuses an open database connection (instead of a new secure connection every time), and a POS check or an idle sync makes only 2–4 small database reads.

Good habits:
- **Close phone orders when the shop closes** (Online orders → untick **Taking phone orders**). Don't leave POS screens on overnight.
- Keep **Receive online orders** on only for the devices that need to see phone orders.
- After a week of real use, check Vercel → project → **Usage** (Function Invocations and Fluid Active CPU), and TiDB Cloud's usage page (every check also reads the database).
- Vercel's Hobby plan is meant for personal, non-commercial projects. A shop that depends on the POS is safer on the **Pro** plan.

## The database

- **`database/debulgado_pos.sql`** is the MySQL database file.
  - Tables: `orders`, `order_items`, `order_item_addons`, `online_orders`, `online_sessions`, `online_blocks`, `stock_items`, `recipe_lines`, `stock_moves`, `expenses`, `cash_counts`, `categories`, `products`, `addons`, `addon_categories`, `shop_settings`, `devices`, `app_settings`.
  - Report views: `daily_sales`, `daily_accounts` (sales, expenses and profit per day) and `product_sales`.
  - It also includes the starting menu.
  - **phpMyAdmin / XAMPP:** create a database, open it, use **Import**, and choose this file.
- **Your live data as a file:** Settings → **Download database (.sql)**.
- **Browse the live data:** TiDB Cloud has a **SQL Editor** where you can run, for example,
  `SELECT * FROM daily_sales;` or `SELECT * FROM daily_accounts ORDER BY day DESC;` against the `debulgado` database.
- Money is stored in pesos with 2 decimals. Order times are the shop's local time.
- **Updating from an older version:** a database made by an older version gets the new parts (the online order, QR session, spam, inventory and accounting tables, the `daily_accounts` view, and new columns such as `online_orders.customer_id`, `shop_settings.cashiers`, the `deleted` column of `categories`, `products` and `addons`, and `online_orders.edited_at` and `edit_count`) added automatically the next time the app starts. Nothing is deleted.
  - The database then remembers which version its tables are at (`schema_signature` in `app_settings`), so each new server instance checks that one row instead of every table and column. A downloaded backup leaves this row out, so a restored database is checked once in full.
- The order QR key is kept in `app_settings` (`order_key`). QR scans (`online_sessions`) and spam blocks (`online_blocks`) are short-lived and left out of the downloaded backup.
- The shop password is stored only as a secure hash, never as plain text.
- A deleted product, add-on or category stays in its table with `deleted = 1` (and `active = 0`), so every device learns about it. The app and the order page never show it again.

**Clearing the test data before opening** (TiDB SQL Editor: paste, press Ctrl+A, then run):
```sql
DELETE FROM order_item_addons;
DELETE FROM order_items;
DELETE FROM orders;
DELETE FROM online_orders;
DELETE FROM online_sessions;
DELETE FROM online_blocks;
DELETE FROM expenses;
DELETE FROM cash_counts;
DELETE FROM devices;
```
- This keeps the menu, the inventory items and the shop password. Every device is signed out.
- Also clear the site data on each laptop and phone (browser settings → site data for debulgado.vercel.app), or their old test sales upload again when they sign in.
- To also start the stock from zero: `DELETE FROM stock_moves; UPDATE stock_items SET quantity = 0;`

**Using a different MySQL host** (Aiven, a school server…):
- Put its details in the same five variables.
- If the connection fails with a certificate error, add `MYSQL_SSL=require`. If the server has no secure connection at all, add `MYSQL_SSL=off`.
- One `DATABASE_URL=mysql://USER:PASSWORD@HOST:PORT/debulgado` also works instead of the five.

## If something goes wrong

- **The app shows a database message:** it names the problem (wrong password, server unreachable…).
  1. Fix the variable in Vercel.
  2. Redeploy.
- **The build fails:**
  1. Open the deployment and read the build log.
  2. If it mentions `npm`, open **Settings → Build and Deployment** and switch off any **Override** toggles left over from the old version.
  3. `vercel.json` already tells Vercel this is a Flask app.
- **Server errors:** Vercel → project → **Logs**.

## Android app

The Android app code is left out of this version for now. The POS works in the phone's browser in the meantime.

## Good to know

- Receipts are not BIR official receipts.
- The senior/PWD discount is a plain percentage of the order; VAT-exemption rules are not modeled.
- The manager PIN (Settings → Shop) protects voids, menu changes, shop details, editing or deleting expenses, removing cash counts, and making a new order QR code, on every device.
- On your own PC without internet hosting:
  1. `pip install -r requirements.txt`
  2. `python index.py`
  3. Open http://localhost:5000. It uses your XAMPP MySQL if `config.py` has its details, otherwise a local SQLite file.
