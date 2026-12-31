# PrinScaX Station

A React + TypeScript front-desk prototype with separate Print and Scan (Xerox) service entry points. The Print workflow receives customer files and manages print options/payment; Scan captures documents with a camera connected to the station, composes A4 PDFs, and hands them to the same print-options/payment flow.

PrinScaX was previously named Printdesk. Existing `PRINTDESK_*` configuration variables, script names, stored settings, and API identifiers remain unchanged for compatibility.

## Run locally

Install Node.js (LTS) and npm, then from this project folder run:

```powershell
npm install
npm run dev
```

Open the local address printed by Vite. Create a production build with `npm run build`.

## Set up PrinScaX on another Windows PC

Copy the complete project source to the new station PC, connect it to the internet for setup, and install/connect its Windows printer driver. Then double-click `setup-substation.bat`. The wizard installs Node.js LTS and SumatraPDF with WinGet when needed, copies `.env.example` to `.env` only if no `.env` exists, lets you select an installed printer and duplex support, optionally configures a OneDrive log folder and unique station ID, installs the locked npm packages, and builds the production app. It does not replace an existing `.env` (only the printer, duplex, and explicitly configured OneDrive log fields are updated), configure Windows Firewall, connect to a central management server, or upload print documents. The older `setup-printdesk.bat` remains as a compatibility launcher.

Requirements and optional integrations:

| Item | Requirement |
| --- | --- |
| Windows 10/11 and PowerShell | Required; printer queue and printing use Windows PowerShell and the Windows Print Management cmdlets. |
| Node.js 22.9 or later with npm | Required. The setup wizard installs Node.js LTS with WinGet. |
| SumatraPDF | Required for PDF and image printing; the wizard installs it per-user with WinGet. |
| Windows printer driver and connection | Required for printing. Install/connect the printer before setup and select its exact Windows printer name in the wizard. |
| Microsoft Word | Optional; required only for `.doc` and `.docx` files. Install and keep Word updated separately. |
| Chrome or another supported modern browser | Recommended on the station; camera access for the Scan workflow requires a supported browser. |
| Private Wi-Fi and Windows Firewall rule | Required for phone uploads. Keep the station and phone on the same Wi-Fi network, allow inbound TCP `3001` on the **Private** profile only, and configure that Wi-Fi to reach the station. Do not create a Public profile rule or router port-forward. |
| Separate LAN internet connection | Optional but recommended for a station with no internet on guest Wi-Fi. Connect the station's second adapter to the internet-enabled LAN; Razorpay validation uses the operating system's outbound route and does not require the phone Wi-Fi to have internet. |

After setup:

1. Review `.env` and set `PRICE_CONTROL_PIN` to a private 4–8 digit manager PIN. Keep `.env` private; it contains credentials and is ignored by Git.
2. Start `start-printdesk.bat`, then open the station Admin settings to configure the guest Wi-Fi QR. These Wi-Fi details are saved locally in `.data/guest-wifi.json`.
3. Enroll the station authenticator again from Admin on the new PC. Its secret is stored locally in `.data/operator-totp.json`.
4. If using UPI, add that station's Razorpay **Live Mode** key ID and secret to `.env`, confirm UPI QR API access is enabled for the merchant, and restart the station. Keep the secret in the ignored `.env` file only.
5. If using WhatsApp intake, configure the Meta app values in `.env` and provide the station with a reachable HTTPS webhook; local Wi-Fi QR uploads do not need these settings.
6. Set up the router and the Private-only TCP `3001` firewall rule described under [Local Wi-Fi intake pilot](#local-wi-fi-intake-pilot), then perform a small test print and a phone upload.

Do not copy `.data/` from the old station unless you intentionally need its local records and understand that it includes customer phone records, Wi-Fi credentials, and authenticator/payment state. Do not copy the old `.env`; enter the destination station's own credentials and settings instead. For updates, copy the new source while preserving the destination's `.env` and `.data/`, then rerun `setup-substation.bat`.

### Optional OneDrive customer visit logs

During setup, answer **Yes** to the OneDrive customer-log prompt, enter the local path of a folder that OneDrive syncs, and give the station a unique ID. The station writes only its own `customer-records-<station-id>.json` file there. Repeat on other PCs using the same shared OneDrive folder, but assign each PC a different station ID. Share the folder with the OneDrive accounts used by every station and let the OneDrive client sync it. PrinScaX writes to the local synced folder; it does not sign in to OneDrive or Google Drive itself. A Gmail address can be the email for a Microsoft account, but the station still needs the OneDrive sync client signed in and configured.

OneDrive sync is asynchronous, so a new record may take time to appear online and requires internet access on the station. The PrinScaX app itself can remain available only on the private LAN. The Admin customer list continues to show records from that station's file only; the per-station files can be opened or combined in Excel when a cross-station report is needed. Do not point this setting at `.data`, the project folder, or a directory containing authenticator, Wi-Fi, session, or payment data. If the configured local folder is unavailable or unwritable, the app reports a log-write error rather than reporting a successful customer record that was not saved. Existing local records remain in `.data/customer-records.json`; switching to OneDrive does not migrate them automatically.

**Retention for this local-network pilot:** customer visit records contain a phone number and timestamp and are retained for 90 days. Expired records are pruned when the station next creates a customer record or the Admin customer list is opened; this is not a scheduled daily purge. Customer print/scan files stay in the station's local `.data` storage and are not archived to OneDrive. Files are deleted after successful printing; otherwise, the default 45-minute session expires and its files are removed during a subsequent intake cleanup. Phone-share copies are removed by periodic cleanup after their link expires, at most 15 minutes after creation. OneDrive's own recycle-bin and version-history retention are separate from PrinScaX's 90-day policy; restrict folder access and do not publish it as a public link.

### Station `.env` settings

The setup wizard selects `API_HOST`, `API_PORT`, `PRINTER_NAME`, and `PRINTER_DUPLEX`. Leave `SUMATRA_PATH` empty to use the standard per-user install path, and leave `PRINTDESK_PUBLIC_URL` empty to let the server detect its current private network address. The other settings are:

| Variable | When to set it |
| --- | --- |
| `PRICE_CONTROL_PIN` | Set a private 4–8 digit PIN before using Admin price controls. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Required only for UPI QR payments; use the destination merchant's test/live keys as appropriate. Never put the secret in browser code. |
| `RAZORPAY_POLL_INTERVAL_MS` | Optional payment status polling interval; default is `2000`. |
| `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID`, `META_GRAPH_API_VERSION` | Optional WhatsApp intake integration. Not used by the local phone upload QR. |
| `API_HOST`, `API_PORT` | Defaults to `0.0.0.0:3001` so phones on the private LAN can connect. `PORT` can override the port for advanced deployments; update the firewall rule to match. |
| `PRINTDESK_PUBLIC_URL` | Set this when you want a named upload URL or the PC has separate Wi-Fi and LAN adapters. For a name, add a router DNS alias such as `prinscax.home.arpa` pointing to the station's reserved guest-Wi-Fi IP, then set `http://prinscax.home.arpa:3001`. Customer phones must use that Wi-Fi/router DNS. Razorpay requests still use the LAN internet route. If blank, the server prefers a detected Wi-Fi/private IPv4 address. |
| `SUMATRA_PATH` | Optional full path if SumatraPDF is installed outside `%LOCALAPPDATA%\SumatraPDF\SumatraPDF.exe`. |
| `PRINTER_NAME`, `PRINTER_DUPLEX` | Selected by setup. Use the exact Windows printer name; enable duplex only when that printer and driver support automatic two-sided printing. |
| `PRINTDESK_DATA_DIR` | Optional path for local station data; default is `.data`. Keep it on a protected local disk. |
| `CUSTOMER_RECORDS_DIR` | Optional local path to a OneDrive-synced shared folder. Each station writes a separate `customer-records-<STATION_ID>.json` file. Leave blank to keep logs in local `.data`. |
| `STATION_ID` | Optional unique station identifier used for the OneDrive log filename. Setup suggests the computer name; use a different ID for every station sharing the folder. |
| `MAX_MEDIA_BYTES`, `MAX_FILES_PER_SESSION`, `SESSION_TTL_MINUTES` | Optional upload limits and session duration; defaults are 25 MB, 10 files, and 45 minutes. |
| `SCAN_LIGHTING_ENABLED`, `SCAN_LIGHT_CONTROL_SCRIPT` | Optional scan-flow DC lighting control. Set enabled to `true` and point the script setting to a PowerShell `.ps1` script or executable that accepts `on` or `off`. PrinScaX switches it on only while the Scan service is open and switches it off when leaving Scan or restarting. The included `server\lcus-1plc-control.ps1` supports LCUS-1PLC/CH340 one-channel relays; set `SCAN_LIGHT_RELAY_PORT` to its COM port. Connect only the intended low-voltage DC lighting supply to the relay output. |

## Local Wi-Fi intake pilot

This flow does not use Meta or require internet on the customer Wi-Fi. The print-station computer and customer phone must be on the same Wi-Fi network, and that network must allow the phone to reach the station. The phone cannot upload over mobile data to a local-only server.

1. Configure a dedicated guest/customer Wi-Fi network. The station PC should connect to this Wi-Fi and also connect its second adapter to the internet-enabled LAN. Allow guest devices to reach only the print-station PC on TCP port `3001`; block guest-to-guest and other LAN access, and do not configure a router port forward from the internet. If the guest network has AP/client isolation or **block access to local network** enabled, the QR upload cannot work; create a station-only exception or use a bridged/private Wi-Fi network.
2. Build and start the server from this folder:

	```powershell
	npm install
	npm run build
	$env:API_HOST = '0.0.0.0'
	npm start
	```

3. Allow Node.js or TCP port `3001` through Windows Defender Firewall on the **Private** network only. Do not enable a Public-network rule.
4. Open `http://localhost:3001` in Chrome on the station computer. For separate guest Wi-Fi and LAN adapters, set `PRINTDESK_PUBLIC_URL` in `.env` to the guest-Wi-Fi address, or to a router DNS name such as `http://prinscax.home.arpa:3001` after mapping that name to the station's reserved guest-Wi-Fi IP. Do not use the LAN-only address. The job QR then uses the guest-Wi-Fi address or name while Razorpay validation uses the station's outbound internet route through the LAN. The attendant page uses loopback-only payment controls.
5. On the station welcome screen, open **Set guest Wi-Fi for QR**, enter the guest SSID and password, and click **Save on this station**. The details are stored in the ignored `.data/guest-wifi.json` file on the station computer. They can be read or changed from the station computer using either `http://localhost:3001` or the station's own LAN address; requests from other devices remain blocked. Use **Forget saved password** to delete them. The password is stored unencrypted, so keep the station PC's Windows account protected. Anyone who scans that QR can read the Wi-Fi credentials, so display it only where intended and change the guest password if it is exposed.
6. Customers scan the first QR and confirm joining Wi-Fi, then scan the second, job-specific PrinScaX QR. The upload route uses `/prinscax/upload/...`; with router DNS configured, the QR shows the named host instead of the numeric IP. The phone must remain connected to the dedicated Wi-Fi; mobile data alone will not work. The upload page checks that the station is reachable and asks them to continue before choosing documents. Files appear in the station's intake flow. The guest network must allow phone-to-station traffic on TCP `3001`; client isolation that blocks guests from the station will prevent uploads. Internet access on this Wi-Fi is not required.

The service welcome screen asks for a 10-digit Indian mobile number before the customer chooses **Print** or **Scan (Xerox)**. The number and ISO timestamp are saved in `.data/customer-records.json` and can be reviewed from **Admin → Customers** on the station computer. Records are removed after 90 days. The scan flow captures document images only after the operator confirms permission and grants camera access; the app does not photograph customers.

Automatic spoken guidance is off by default. Use **Admin → Voice** to enable or disable it; the setting is saved in `.data/voice-settings.json`. Voice-control rows are hidden and microphone commands are unavailable. After enabling Voice, select English or **தமிழ்** on the home screen. English uses the browser voice. Tamil prefers a feminine **Tamil (India), `ta-IN`** voice in the browser or on Windows; if none is installed, the station plays Tamil audio from `/api/station/speech` (kiosk PC only, internet required). Browsers may require a tap before audio plays. The Admin PIN gates the interface but is not authentication for local operator APIs.

The QR job link expires after 45 minutes. The server accepts at most 10 files per session and 25 MB per file, and removes expired session data on later intake activity. Use non-sensitive files for this pilot; uploads are not malware-scanned and the local server is not hardened for public internet exposure.

The scanned-documents screen offers separate choices to continue to the existing print-options flow or **Send scanned documents to phone**. The phone-sharing choice goes directly to its payment screen without entering print options or starting printing. Only after UPI is verified by Razorpay or cash is confirmed by the attendant does PrinScaX prepare and show the separate, read-only phone-sharing QR. The phone must be on a network that can reach the station. Each phone/browser first sees the number of PDFs and an explicit approval prompt; file names and downloads are shown only after that device approves. Each PDF is downloaded separately. Transfer links expire within 15 minutes (or the configured session lifetime if shorter); expired files are removed by the station's periodic cleanup. Treat the QR/link as private while active. Consent is stored per browser for that transfer, and approval is limited to 10 devices.

## Feature organization

- The existing print and payment workflow is grouped under `src/features/printing/`.
- The Scan (Xerox) entry page and scan-specific configuration are grouped under `src/features/scanning/`.
- The welcome service chooser and its labels are in `src/features/home/`.
- React, Vite, and shared runtime dependencies remain managed by the root package manifest. Scan PDF composition uses the existing `pdf-lib` dependency; no scan-only package manifest is needed.
- The Scan workflow captures front/back images through a browser camera, removes the white backing locally, and automatically isolates the non-white document area when possible. The operator can create a freeform crop by dragging over the original image, then move or resize it from its four edges or corners; no crop aspect ratio is forced. Manual cropping is available even when automatic detection fails. Local contrast and sharpness controls adjust the cropped image before it enters the PDF; processing stays in the browser and document images are not sent to an external AI service. Adjustments cannot restore detail the camera did not capture. The final print layout can be previewed and approved or rescanned. Supported layouts include small ID cards (front/back side-by-side at actual card size near the top of A4), large ID cards (side-by-side), single-sided A4, two-sided A4/marksheets (one side per PDF page), and ration cards (front above back on one page).
- Captures and crops are preserved as PNGs to avoid repeated lossy JPEG compression. Camo is preferred when available and is asked for 1920×1080 video; other cameras request portrait A4 capture (1488×2104, approximately 200 dpi) where supported. The actual cropped image resolution is shown in its preview; final page composition fits the freeform crop into the selected print layout. Detection uses a smaller analysis copy but crops the original camera frame, so no source detail is discarded during crop analysis. Software cannot restore detail not captured by the camera. For clear prints, use even lighting, avoid glare/shadows, hold the camera steady, and verify text in the preview.
- Station-camera access requires a supported browser permission; on `localhost`, Chrome should ask when **Start camera** is clicked. Windows can expose phone cameras through Camo or DroidCam as well as the PHOCUS 18A. Grant camera permission in Chrome before device names and live preview are available. Images are processed in the browser and remain there until continuing to Print.
- The Konica Minolta 205i is listed by Windows but was reported offline during the implementation. To use its automatic duplex, connect it, set `PRINTER_NAME` to its installed Windows printer name and `PRINTER_DUPLEX=true` in `.env`, then restart the station. The two-sided print option is enabled only when the server reports duplex configured; the Canon remains the default sample configuration.

## Current behavior

- The welcome screen offers separate **Print** and **Scan (Xerox)** services. **Print** opens the existing customer journey: local upload QR, document receipt, print options, payment QR, then print status.
- The station displays an animated PrinScaX screensaver after five minutes without mouse, touch, or keyboard activity. It requests a browser screen wake lock while the kiosk is open so the device does not blank the display over the screensaver; browser or OS power policies may still need configuration if wake locks are unavailable. The screensaver covers kiosk screens, not customer upload or phone-transfer pages; waking it returns to the current workflow.
- **Scan (Xerox)** opens the document-specific camera flow. The operator selects a document type, captures and crops each required side, then either scans another document or continues to the shared print-options and payment flow.
- The station also supports selecting or dragging files directly from its own browser; received images appear as thumbnails.
- The received-documents page and Print options page each provide a top-of-page continue shortcut as well as the existing lower button. Entering Print options scrolls its panel to the top so the file settings and preview start in view.
- In **Print options**, JPG and PNG uploads can be cropped and have contrast adjusted with **Preview & adjust images**. This adjustment is done at the station after upload; it is not available on the phone upload page, and PDF/DOC/DOCX files are not adjustable with this tool. Choosing **Done** saves the adjusted image as a PNG in the station's session storage, replacing the stored image so the print preview and print job use the saved adjustment. The original upload is replaced; adjustments are locked once payment or printing starts.
- Simulated upload failure offers QR regeneration and returns to the welcome screen.
- Choose black & white or color, portrait or landscape A4 orientation, number of pages, copies, all pages or a custom range, and one-sided or two-sided output. The right-side live preview updates for the selected file and orientation; on narrow screens the options and preview stack vertically.
- On the station computer open `http://localhost:3001`, choose **Admin → Pricing**, enter black-and-white, color, duplex-discount and scan rates, then re-enter the manager PIN to **Save pricing**. Rates persist in `.data/pricing.json` by default. The server calculates and locks each payment's amount and print settings; if prices changed, review the updated total and retry. The minimum payment is INR 1.
- Page counts must be detected automatically; an uncountable file cannot proceed to payment and must be replaced with a readable supported file. Scan-to-phone uses the saved scan rate for one copy of each scanned page.
- The payment step uses Razorpay UPI verification by default. Cash payment is disabled by default; to temporarily enable the attendant-confirmed cash flow, set `ENABLE_CASH_PAYMENTS=true` in the station `.env` and restart the server. Razorpay advances only after a captured INR payment matching the expected amount is found server-side.
- After payment, **Send to printer** prints the uploaded files on the station's configured printer, each with its own settings. Automatic two-sided printing is enabled only when a duplex-capable printer is configured with `PRINTER_DUPLEX=true`.
- Each received file has its own print options (color, portrait/landscape orientation, page range, copies), and the price is the sum of the files. **Use these settings for all files** copies one file's settings to the rest. Supported formats are PDF, DOC, DOCX, JPG/JPEG, and PNG. Every printed page is composed onto an A4 page, scaled to fit without cropping. The preview shows the first page from the selected page range.

## Production integrations required

This local pilot is not a hardened production service. A production deployment needs:

1. A reachable backend that creates one-time upload sessions and QR URLs, accepts and validates uploaded files, stores them securely, and expires them after the job.
2. A payment provider or bank integration that creates the payment request and verifies signed server-side callbacks or reconciles transactions. The live Razorpay integration below must remain restricted to the merchant account and station configuration approved for this deployment.
3. Printing is handled by the station server (see **Printing** below). A managed print server or a hardened document-conversion sandbox is still advisable before opening this to the public.
4. Operator configuration and secrets stored server-side, plus retention, malware scanning, and audit policies for customer documents.

## Razorpay payment verification

1. Create/activate a Razorpay merchant account and request activation for the **UPI QR Codes API**. Razorpay documents this API as an account-enabled feature; the app cannot create payment QRs until Razorpay enables it.
2. Generate **Live Mode** API keys in the Razorpay Dashboard. Put `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in the ignored local `.env` file. Never put the key secret in browser code, Git, or chat.
3. Restart the server and open the attendant UI at `http://localhost:3001`. Payment creation and status routes reject non-loopback network clients, so do not use the station's LAN IP in the attendant browser. Customers still use the LAN IP encoded in their job QR.
4. At the payment step, select **UPI Payment** to create a single-use, exact-amount UPI QR; no authenticator code is required for UPI. Customers can pay with Google Pay or another UPI app. Razorpay confirmation is still required before printing is enabled. For **Cash to be paid at counter**, the attendant confirms received cash with the station authenticator.
5. The station server polls Razorpay every few seconds and advances only for a captured INR payment whose amount exactly matches the QR. The station needs outbound internet access for these checks; no public webhook is required for this LAN pilot.
6. Keep the live merchant account, QR API activation, gateway fees, and settlement timing under the merchant's operational controls. The station server records only the captured payment that matches the exact INR amount and QR request.

## Cash payment confirmation

Cash is not automatically verifiable. On the payment step, scan the authenticator setup QR with a TOTP app (Google Authenticator, Microsoft Authenticator, or another compatible app) and confirm setup with the current six-digit code. The TOTP secret is generated and stored in the ignored local `.data/operator-totp.json` file; the provisioning QR is available only on the station computer at `http://localhost:3001`. Use a fresh code for each admin action; codes rotate every 30 seconds and cannot be reused. Five incorrect/replayed codes trigger a five-minute lockout. If the authenticator is lost, stop the server, remove `.data/operator-totp.json`, restart locally, and enroll a replacement authenticator.

After physically receiving the exact cash amount, the attendant selects **Cash at counter**, enters the current authenticator code, and the job is marked paid immediately. No second code is needed. The code is single-use and the endpoint is restricted to the station computer. This records the attendant's confirmation; it must not be presented as bank-verified payment.

## Printing

The station server prints from the same Windows PC the printer is attached to.

- **PDF, JPG/JPEG, and PNG** print silently through [SumatraPDF](https://www.sumatrapdfreader.org/). Every page is composed onto the selected portrait or landscape A4 size and scaled proportionally without cropping; the right-side print-options preview uses the same page preparation. Images are first fitted onto an A4 PDF page. Install SumatraPDF per-user with `winget install --id SumatraPDF.SumatraPDF --scope user`. The default path is `%LOCALAPPDATA%\SumatraPDF\SumatraPDF.exe`; override it with `SUMATRA_PATH`.
- **Word documents (.doc/.docx)** are converted to PDF by the installed Microsoft Word (read-only, macros force-disabled, via `server/word-to-pdf.ps1`) and then printed the same way. Word must be installed on the station. Opening untrusted customer documents in Word carries risk; keep Word patched.
- The printer is the Windows default unless `PRINTER_NAME` is set to an installed printer name.
- Color or black and white, copies, and the page range are sent as print settings. Black and white relies on the printer driver honouring monochrome.
- Printing starts only from the station computer (loopback), only for a job whose payment is marked paid, and only once per job. Files are deleted after a successful print or when the session expires.
- "Sent to printer" means the job was handed to Windows; it does not confirm physical output. Central Station can report Windows printer/queue error states when the driver exposes them, otherwise status is **Unknown**. Its paper count is an estimate based on operator-entered stock and successful PrinScaX jobs only; it cannot account for external printing, removals, failed pages, or jams.
- **Print a test page** (footer of the station page) prints a one-page test without a job.
### USB flash-drive intake

On the station receive screen, choose **Select files from USB** to quickly list supported files in nested folders on attached removable drives. Search file and folder names with the USB-only English/Tamil virtual keyboard, select the files to import, and then wait while Windows Defender scans that selection (allow up to 30 seconds; longer scans continue without blocking other PrinScaX functions). PrinScaX never opens, executes, deletes, or writes to the USB source, never exposes drive paths to phone browsers, and only lists PDF, DOCX, JPG/JPEG, PNG, XLS, and XLSX files within the configured size and count limits. Selected files are copied into private session storage after scanning. If the scan fails or reports an unsafe file, remove the USB drive and do not continue.

After the print queue is empty and the customer confirms receipt, use **Safely remove USB drive** to ask Windows to eject the drive. Wait for Windows to confirm before physically removing it; if Windows reports that the device is in use, close any remaining applications using it and retry. This requires Windows Defender's PowerShell cmdlets and Windows device-ejection support, and is station-local; it is not a substitute for keeping removable media malware-free.
