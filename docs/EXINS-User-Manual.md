# EXINS / JKsur+ User Manual

## About this manual

EXINS is a web-based inventory and sales management system for JKsur+. It includes a public product showcase, staff point of sale (POS), inventory management, and owner-only business reporting tools.

Open the deployed EXINS website using the URL provided by the system administrator. The pages and menu options you can use depend on your account role.

## Customer / Visitor — Browse the Showcase Shop

Customers and visitors can browse without signing in. The public showcase is for viewing products; it does not place or pay for orders online.

1. Open **Showcase Shop** (this is the default page for visitors).
2. Use **Search clothing** to find products by name or category.
3. Select a category, or leave **All Items** selected to browse every category.
4. Enter a value under **Budget amount (₱)** to show products at or below your budget.
5. Select a product card to view its photos, description, size, price, and available quantity. If the item has a product link, select **Visit product link** to open it.
6. To ask about availability or purchase, use the store contact information displayed on the showcase page.

*Note: Only products with available stock are shown. The showcase does not have a cart or online checkout.*

## Staff / Owner — Sign In and Sign Out

1. Select **Staff / Owner Sign In** in the top navigation.
2. Enter the email address and password issued for your account, then select **Sign In**.
3. The system opens the pages allowed for your role:
   - **Staff:** POS and Inventory Management, with Showcase Shop and Receipts also available.
   - **Owner (admin):** Dashboard, Inventory Management, Finance Management, Sales Forecast, and Invexa. Additional pages are under **Others**.
4. To finish, select the **Sign Out** icon in the top navigation.

*Note: Customer self-registration is not available from the current app interface. Ask the system administrator for staff or owner access. Do not share your password.*

## Staff / Owner — Point of Sale (POS)

1. Open **POS** from the navigation.
2. Find an item by typing its product name or barcode in **Type-in Product Code**. Select **Add Item** or the matching product’s **+ Add** button. A barcode scanner is not required.
3. Review the **Current Cart Bag**. Adjust item quantities or remove items as needed. Quantities cannot exceed available stock.
4. Confirm the sale date. Enter a customer name if known; this field is optional.
5. Review the subtotal. To apply a discount, select **+ Add Discount** and enter a valid amount.
6. Select **Cash** or **GCash**, then enter the amount tendered. Check that the calculated change is correct.
7. Select **Confirm Transaction**. When the transaction succeeds, the system deducts sold quantities from stock and displays the receipt.
8. Review the receipt from its receipt window, or find it later under **Others > Receipts**.

*Important: Confirm the products, quantities, discount, payment method, and amount tendered before completing a transaction.*

## Staff / Owner — Inventory Management

Open **Inventory Management**. The module has four sections: **Bale Suppliers**, **Product Categories**, **Bale Management**, and **Product List**. Add the supporting records before creating products.

### Register a supplier

1. Select **Bale Suppliers**.
2. Enter the required company name and contact person. Add the email, contact number, address, or description if available.
3. Select the save button on the form.
4. Use the supplier list to search, review, edit, or remove a supplier.

### Add a product category

1. Select **Product Categories**.
2. Enter a category name. Choose a color and add a description if useful.
3. Save the category. It can then be selected when recording a bale.

### Record a bale

1. Select **Bale Management**.
2. Enter the bale name, choose an existing product category and supplier, and enter the total purchase price and whole-number quantity.
3. Review the calculated purchase cost per piece, add a description if needed, and save the bale.
4. Use the bale list to review or update bale details and its status (such as sealed, opened, or depleted).

### Add or update a product

1. Select **Product List**.
2. Enter the product name and choose its bale code. The category and cost information can be filled from the selected bale.
3. Enter the selling price and available quantity. Add a size, description, or external product link if relevant.
4. Add product photos if desired. The app accepts JPEG, PNG, WebP, GIF, or AVIF images, up to 10 photos per product and 5 MB per photo.
5. Save the product. The system assigns an item code/barcode for POS lookup.
6. To change an item, select **Edit** beside it, update the details, and save. To remove an item, select **Delete** and confirm the prompt.

*Tip: Keep product names, bale links, prices, and stock quantities accurate. POS sales reduce product stock automatically.*

### Log a lost or recovered item

1. In **Product List**, select **Log Lost Item**.
2. Search for and select the product, enter the whole-number quantity, and add a reason or loss note.
3. Select **Confirm & Log Lost Item**. The system deducts the reported quantity from available stock.
4. Select **View Lost Items** to review missing items. When an item is recovered, use its found/recovery action to record the quantity and date. Choose whether to return the recovered quantity to available inventory.

## Owner (Admin) — Dashboard

1. Open **Dashboard** after signing in as the owner.
2. Use the date filters (**All time**, **Today**, **Last 7d**, **This month**, or **Custom**) to change the reporting period.
3. Review the sales, expenses, gross profit, net profit, and other performance summaries.
4. Review the sales-versus-expenses chart, monthly/category summaries, top customers, and slow-moving products. Use the available selectors to change the month or category.
5. Select dashboard shortcuts to open Inventory Management, Finance Management, or Sales Forecast.

*Dashboard figures depend on the sales, inventory, and expense records entered in the system. Check the selected date range when reviewing totals.*

## Owner (Admin) — Finance Management

Finance Management has **Expense Accounts**, **Record Expense**, and **Transaction History** sections.

### Create or maintain expense accounts

1. Open **Finance Management > Expense Accounts**.
2. Enter an account name and a monthly budget greater than zero. Add a description or badge color if useful.
3. Save the account. Review the monthly budget utilization and summary, and edit or delete accounts as needed.

### Record an expense

1. Select **Record Expense**.
2. Choose an expense account. If there are no accounts, create one in **Expense Accounts** first.
3. Enter the amount and date, then select the payment method: Cash, GCash, Bank Transfer, or Card.
4. Optionally upload a receipt photo and enter a description or purpose.
5. Select **Record & Disburse Expense**. Review the saved entry in Transaction History.

### Review or export transaction history

1. Select **Transaction History**.
2. Search by product code/name, order number, description, or payment method.
3. Filter by inflow or outflow, payment method, and date. Use **Reset** to clear filters.
4. Select the CSV export option to download the records currently included by the filters.

## Owner (Admin) — Sales Forecast

1. Open **Sales Forecast**.
2. Choose a forecast interval: daily, weekly, or monthly.
3. Select the forecast horizon available for that interval and choose a product category, or **All Store Categories Combined**.
4. Compare historical actual sales with the projected values in the chart. Select or hover over chart points to inspect their details.
5. Review the forecast insight and recommendation when available.

*Forecasts are estimates based on recorded sales, not guaranteed results. Check the underlying records and current inventory before making purchasing or pricing decisions.*

## Owner (Admin) — Invexa Assistant

1. Open **Invexa** from the main navigation.
2. Type a question about store sales, inventory, categories, orders, suppliers, expenses, forecasts, or stock status.
3. Select **Send** and review the response.
4. Select **Clear Chat** and confirm if you want to clear the conversation.

*AI responses are informational. Verify important figures and business decisions against the system records.*

## Owner / Staff — Receipts

1. Open **Others > Receipts**. Staff can also select **Receipts** from the navigation menu.
2. Choose a date filter: **All time**, **Today**, **Last 7d**, **This month**, or **Custom**. For a custom range, enter the start and end dates.
3. Review receipt number, customer, items, total, payment method, and date/time. The page also summarizes cash, GCash, and total inflow for the selected range.
4. Select **View receipt** to open and review a receipt.
5. Use the page controls to move through older receipts.

## Owner (Admin) — exBIN and Status Log

### Restore deleted records in exBIN

1. Open **Others > exBIN**.
2. Review deleted records and their deletion dates. Select the records you want to recover.
3. Select the restore action and confirm if prompted.

*Deleted records can be restored for 30 days. After that, they are permanently deleted.*

### Review the Status Log

1. Open **Others > Status Log**.
2. Choose a date filter to narrow the log.
3. Review logged additions, edits, deletions, sales, and lost/found item activity, including the recorded role and time.

## Helpful reminders

- Navigation options are role-based. If a page is missing, confirm that you signed in with the intended account.
- The moon/sun button in the top navigation switches between dark and light themes.
- The website is responsive; on a smaller screen, open the navigation menu to reach other pages.
- Use accurate dates, prices, quantities, and transaction details. Correct records keep stock levels and reports useful.
- If an error appears or data does not load, note the message and contact the system administrator. Do not retry a sale or expense repeatedly without checking whether it was already saved.
